import { apiFetch } from '@/src/api/http';
import type { ProactivityLevel, QuietHours } from '@/src/types/context';

/**
 * Pushes the user's proactivity choice to the cloud.
 *
 * The server runs its own Silence Gate for device-originated events, so a
 * preference that only lives on the phone would silently disagree with what
 * actually gets delivered.
 */
export async function syncProactivityToServer(input: {
  level: ProactivityLevel;
  quietHours?: QuietHours;
}): Promise<void> {
  await apiFetch('/v1/proactivity', {
    method: 'POST',
    body: { level: input.level, quietHours: input.quietHours },
    timeoutMs: 8000,
  });
}
