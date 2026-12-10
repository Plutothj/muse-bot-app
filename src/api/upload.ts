import { File, UploadType } from 'expo-file-system';
import { Platform } from 'react-native';

import { API_BASE_URL, apiFetch, getAuthToken } from '@/src/api/http';
import { loadAuthToken } from '@/src/services/authToken';
import { diagnostics } from '@/src/services/diagnostics';
import type { ArtifactRef } from '@/src/types/muse';

/**
 * Attachment upload.
 *
 * Picking a file only records a local URI; without this the composer showed a
 * thumbnail and "sent" an empty message. Files are uploaded first, then the
 * resulting server ids ride along with the chat message so the agent can read
 * them.
 *
 * `expo/fetch` + FormData works on native; on web the browser handles it.
 */

export type UploadedAttachment = {
  id: string;
  /** Server-side file id, referenced by the chat request body. */
  fileId: string;
  kind: 'image' | 'pdf' | 'file' | 'location';
  name: string;
  uri: string;
  /** Signed URL the agent can read, when the server returns one. */
  url?: string;
  sizeBytes?: number;
  mimeType?: string;
  artifact?: ArtifactRef;
  indexed?: boolean;
};

type UploadResponse = {
  id?: string;
  fileId?: string;
  url?: string;
  indexed?: boolean;
  artifact?: ArtifactRef;
};

function guessMimeType(name: string, kind: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.heic')) return 'image/heic';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.md')) return 'text/markdown';
  if (lower.endsWith('.txt')) return 'text/plain';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (kind === 'image') return 'image/jpeg';
  return 'application/octet-stream';
}

/**
 * Uploads one attachment, reporting byte-level progress.
 *
 * Progress comes from `File.upload()` on native: the bytes stream from disk
 * inside the OS networking stack and `onProgress` reports the sent count, so a
 * large video neither buffers in JS memory nor leaves the chip at a fake 100%.
 *
 * Resolves `null` on failure so the caller can keep the message sendable and
 * surface a retry instead of blocking the whole turn.
 */
export async function uploadAttachment(input: {
  uri: string;
  name: string;
  kind: 'image' | 'pdf' | 'file' | 'location';
  addToLibrary?: boolean;
  /** 0-100, called as bytes leave the device. */
  onProgress?: (percent: number) => void;
}): Promise<UploadedAttachment | null> {
  // Location shares are metadata only, nothing to upload.
  if (input.kind === 'location') return null;

  try {
    const mimeType = guessMimeType(input.name, input.kind);
    const result = await uploadBytes({
      uri: input.uri,
      name: input.name,
      kind: input.kind,
      mimeType,
      addToLibrary: input.addToLibrary,
      onProgress: input.onProgress,
    });

    const fileId = result.fileId ?? result.id;
    if (!fileId) {
      diagnostics.warn('upload', '上传响应缺少 fileId', { name: input.name });
      return null;
    }

    return {
      id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      fileId,
      kind: input.kind,
      name: input.name,
      uri: input.uri,
      url: result.url,
      mimeType,
      artifact: result.artifact,
      indexed: result.indexed,
    };
  } catch (error) {
    diagnostics.warn('upload', '附件上传失败', {
      name: input.name,
      kind: input.kind,
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/** Uploads a batch, preserving order and dropping the ones that failed. */
export async function uploadAttachments(
  inputs: Array<{ uri: string; name: string; kind: 'image' | 'pdf' | 'file' | 'location' }>,
): Promise<UploadedAttachment[]> {
  const results = await Promise.all(inputs.map((input) => uploadAttachment(input)));
  return results.filter((item): item is UploadedAttachment => item !== null);
}

/**
 * Sends the file and returns the parsed server response.
 *
 * On native this is `File.upload()`: the bytes stream from disk inside the OS
 * networking stack, progress is reported as they are actually sent, and a 4 GB
 * video costs no JS heap. The FormData/fetch path is kept for web only, where
 * `file.upload` does not exist.
 */
async function uploadBytes(input: {
  uri: string;
  name: string;
  kind: string;
  mimeType: string;
  addToLibrary?: boolean;
  onProgress?: (percent: number) => void;
}): Promise<UploadResponse> {
  if (Platform.OS === 'web') {
    const form = new FormData();
    const blob = await (await fetch(input.uri)).blob();
    form.append('file', blob, input.name);
    form.append('kind', input.kind);
    form.append('name', input.name);
    if (input.addToLibrary) form.append('addToLibrary', '1');
    // The browser reports no upload progress on fetch; the chip simply shows
    // the completed state once the response arrives.
    const response = await apiFetch<UploadResponse>('/uploads', {
      method: 'POST',
      body: form,
      timeoutMs: 120_000,
    });
    input.onProgress?.(100);
    return response;
  }

  const file = new File(input.uri);
  await loadAuthToken();
  const token = getAuthToken();
  const parameters: Record<string, string> = { kind: input.kind, name: input.name };
  if (input.addToLibrary) parameters.addToLibrary = '1';
  const result = await file.upload(`${API_BASE_URL}/uploads`, {
    httpMethod: 'POST',
    uploadType: UploadType.MULTIPART,
    fieldName: 'file',
    mimeType: input.mimeType,
    // Multi-part framing bytes are counted by the native side, so the reported
    // total is slightly larger than the file; the percentage still tracks.
    parameters,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    onProgress: ({ bytesSent, totalBytes }) => {
      if (totalBytes <= 0) return;
      input.onProgress?.(Math.min(99, Math.round((bytesSent / totalBytes) * 100)));
    },
  });

  if (result.status < 200 || result.status >= 300) {
    throw new Error(`上传失败 (${result.status})`);
  }
  input.onProgress?.(100);

  const parsed = result.body ? (JSON.parse(result.body) as UploadResponse) : ({} as UploadResponse);
  return parsed;
}

/**
 * Uploads a recorded clip to the ASR endpoint and returns the transcript.
 *
 * The voice screen used to build a `FormData` and append a React-Native-shaped
 * `{ uri, name, type }` object cast to `Blob`. `fetchWithAuth` goes through
 * `expo/fetch`, whose FormData converter explicitly rejects a part that is
 * neither a string nor a real Blob ("Unsupported FormDataPart implementation"),
 * so every voice turn failed before the request left the device.
 *
 * Multipart is therefore built by the native uploader on device, exactly like
 * attachment uploads. Web keeps the Blob path, where `File.upload` does not
 * exist.
 */
export async function transcribeAudio(input: {
  uri: string;
  mimeType: string;
  name?: string;
}): Promise<{ text: string }> {
  const fileName = input.name ?? 'clip.m4a';

  if (Platform.OS === 'web') {
    const form = new FormData();
    const blob = await (await fetch(input.uri)).blob();
    form.append('file', blob, fileName);
    return apiFetch<{ text: string }>('/v1/asr', {
      method: 'POST',
      body: form,
      timeoutMs: 120_000,
    });
  }

  const file = new File(input.uri);
  await loadAuthToken();
  const token = getAuthToken();
  const result = await file.upload(`${API_BASE_URL}/v1/asr`, {
    httpMethod: 'POST',
    uploadType: UploadType.MULTIPART,
    fieldName: 'file',
    mimeType: input.mimeType,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });

  if (result.status < 200 || result.status >= 300) {
    // The ASR route reports the reason in a JSON body; surface it rather than a
    // bare status code, which is all the voice screen had before.
    let detail = '';
    try {
      const parsed = result.body ? (JSON.parse(result.body) as { error?: string }) : null;
      detail = parsed?.error ?? '';
    } catch {
      // Non-JSON error body; the status is the message.
    }
    throw new Error(detail || `语音识别失败 (${result.status})`);
  }

  const parsed = result.body ? (JSON.parse(result.body) as { text?: string }) : null;
  return { text: parsed?.text ?? '' };
}
