import type { ChatMessage } from '@/src/types/muse';

export function equalAttachmentValues(left?: string[], right?: string[]): boolean {
  return (left?.length ?? 0) === (right?.length ?? 0)
    && (left ?? []).every((value, index) => value === right?.[index]);
}

export function uploadedImageUris(
  files: ReadonlyArray<{ kind: string; uri: string }>,
  uploaded: ReadonlyArray<{ kind: string; uri: string; url?: string }>,
): string[] {
  const references = new Map(uploaded.filter((file) => file.kind === 'image' && file.url)
    .map((file) => [file.uri, file.url]));
  return files.filter((file) => file.kind === 'image')
    .map((file) => references.get(file.uri) ?? file.uri);
}

export function recoverMessageAttachments(existing: ChatMessage, incoming: ChatMessage): ChatMessage {
  if (existing.role !== 'user' || !incoming.attachmentUris?.length
    || equalAttachmentValues(existing.attachmentUris, incoming.attachmentUris)) return existing;
  return { ...existing, attachmentUris: incoming.attachmentUris };
}

export function attachmentRequest(uri: string, baseUrl: string, token: string | null): {
  uri: string;
  headers?: Record<string, string>;
} {
  const base = new URL(`${baseUrl.replace(/\/$/, '')}/`);
  const target = new URL(uri.startsWith('/') && !uri.startsWith('//') ? `${baseUrl.replace(/\/$/, '')}${uri}` : uri);
  const protectedPath = target.origin === base.origin && (
    target.pathname.startsWith(`${base.pathname}uploads/`)
    || target.pathname.startsWith(`${base.pathname}files/`)
  );
  if (!['https:', 'http:', 'file:', 'content:', 'blob:', 'data:'].includes(target.protocol)) {
    throw new Error('Unsupported image URL');
  }
  if (!protectedPath) return { uri };
  target.searchParams.delete('token');
  return { uri: target.toString(), ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}) };
}
