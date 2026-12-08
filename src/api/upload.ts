import { File } from 'expo-file-system';
import { Platform } from 'react-native';

import { apiFetch } from '@/src/api/http';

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
};

type UploadResponse = {
  id?: string;
  fileId?: string;
  url?: string;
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
 * Uploads one attachment. Resolves `null` on failure so the caller can keep the
 * message sendable and surface a retry instead of blocking the whole turn.
 */
export async function uploadAttachment(input: {
  uri: string;
  name: string;
  kind: 'image' | 'pdf' | 'file' | 'location';
}): Promise<UploadedAttachment | null> {
  // Location shares are metadata only, nothing to upload.
  if (input.kind === 'location') return null;

  try {
    const form = new FormData();

    if (Platform.OS === 'web') {
      // On web the picker hands us a blob: URL; fetch it back into a Blob.
      const blob = await (await fetch(input.uri)).blob();
      form.append('file', blob, input.name);
    } else {
      // expo-file-system exposes a File class that FormData accepts directly,
      // which avoids reading the whole file into JS memory.
      const file = new File(input.uri);
      form.append('file', file as unknown as Blob, input.name);
    }

    form.append('kind', input.kind);
    form.append('name', input.name);

    const result = await apiFetch<UploadResponse>('/v1/files', {
      method: 'POST',
      body: form,
      timeoutMs: 120_000,
    });

    const fileId = result.fileId ?? result.id;
    if (!fileId) return null;

    return {
      id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      fileId,
      kind: input.kind,
      name: input.name,
      uri: input.uri,
      url: result.url,
      mimeType: guessMimeType(input.name, input.kind),
    };
  } catch {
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
