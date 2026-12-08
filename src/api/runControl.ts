import { apiFetch } from '@/src/api/http';

/**
 * Tracks the run id of the in-flight chat turn.
 *
 * The stop button needs to kill the *server* run: closing the SSE response alone
 * leaves the agent loop running and burning tokens. The run id arrives on the
 * `X-Muse-Run-Id` response header, which `useChat` does not surface — so the
 * transport records it here.
 */
let currentRunId: string | null = null;

export function rememberRunId(runId: string | null): void {
  currentRunId = runId;
}

export function forgetRunId(): void {
  currentRunId = null;
}

/**
 * Aborts the server-side run, then lets the caller tear down the stream.
 * Best-effort: the local stop must still work if the request fails.
 */
export async function abortCurrentRun(): Promise<boolean> {
  const runId = currentRunId;
  currentRunId = null;
  if (!runId) return false;
  try {
    const result = await apiFetch<{ aborted: boolean }>(`/v1/runs/${runId}/abort`, {
      method: 'POST',
      timeoutMs: 8000,
    });
    return result.aborted;
  } catch {
    return false;
  }
}
