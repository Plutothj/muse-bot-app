import * as Updates from 'expo-updates';
import { useEffect } from 'react';

import { showBanner } from '@/src/components/notifications/InAppBanner';
import { diagnostics } from '@/src/services/diagnostics';

/**
 * OTA status and manual update checks.
 *
 * `expo-updates` downloads on launch and applies on the next launch, but the
 * app gave no sign of either — users could not tell whether their build was the
 * embedded one. Everything here reads the native module and never guesses.
 */

export type AppUpdateInfo = {
  enabled: boolean;
  runtimeVersion: string | null;
  updateId: string | null;
  createdAt: string | null;
  isEmbeddedLaunch: boolean;
};

export type AppUpdateCheck =
  | { status: 'latest' }
  | { status: 'ready' }
  | { status: 'unavailable' }
  | { status: 'error'; error: string };

export function currentAppUpdateInfo(): AppUpdateInfo {
  return {
    enabled: Updates.isEnabled,
    runtimeVersion: Updates.runtimeVersion,
    updateId: Updates.updateId,
    createdAt: Updates.createdAt ? Updates.createdAt.toISOString() : null,
    isEmbeddedLaunch: Updates.isEmbeddedLaunch,
  };
}

export function shortUpdateId(updateId: string | null): string | null {
  if (!updateId) return null;
  return updateId.length > 12 ? updateId.slice(0, 12) : updateId;
}

/** Checks the manifest and downloads the bundle when a newer one exists. */
export async function checkForAppUpdate(): Promise<AppUpdateCheck> {
  if (!Updates.isEnabled) return { status: 'unavailable' };
  try {
    const result = await Updates.checkForUpdateAsync();
    if (!result.isAvailable) return { status: 'latest' };
    const fetched = await Updates.fetchUpdateAsync();
    return { status: fetched.isNew ? 'ready' : 'latest' };
  } catch (error) {
    const message = error instanceof Error ? error.message : '检查更新失败';
    diagnostics.warn('updates', '检查更新失败', { message });
    return { status: 'error', error: message };
  }
}

export async function applyAppUpdate(): Promise<void> {
  await Updates.reloadAsync();
}

/**
 * Mounted once in the root layout: when a downloaded update is waiting, offer
 * a restart instead of applying it silently on some later cold start.
 */
export function UpdateReadyBanner() {
  const { isUpdatePending } = Updates.useUpdates();
  useEffect(() => {
    if (!isUpdatePending) return;
    diagnostics.info('updates', '新版本已下载，等待重启');
    showBanner({
      title: '新版本已就绪',
      body: '重启应用后生效，当前对话不会丢失',
      tone: 'info',
      durationMs: 20_000,
      action: { label: '立即重启', onPress: () => void applyAppUpdate() },
      onPress: () => void applyAppUpdate(),
    });
  }, [isUpdatePending]);
  return null;
}
