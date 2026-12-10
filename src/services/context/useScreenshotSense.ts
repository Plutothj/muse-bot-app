import * as Linking from 'expo-linking';
import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';

import { extractClipboardOrDocument } from '@/src/ai/local/localIntelligenceHub';
import { redactPII } from '@/src/ai/local/piiRedaction';
import { envelope } from '@/src/services/context/ContextEngine';
import { recordContextEvent } from '@/src/services/context/ContextSync';
import {
  findLatestScreenshot,
  hasMediaPermission,
  primeScreenshotCursor,
  watchScreenshots,
  type RecentScreenshot,
} from '@/src/services/context/screenshotWatcher';
import { showToast } from '@/src/services/toast';
import { useContextStore } from '@/src/store/useContextStore';

/**
 * Foreground screenshot sensing (v2 spec 3.1).
 *
 * Android exposes no screenshot broadcast to apps, so this checks the media
 * library on foreground transitions instead of polling on a timer: a screenshot
 * is almost always taken in another app and acted on when the user returns to
 * Muse. OCR and the digest run on-device; only the redacted structured fact
 * reaches the cloud.
 *
 * Also honours the Quick Settings "识屏记一笔" tile, which lands with
 * `intent=screen-capture` and would otherwise be ignored by the watcher.
 */

/** Same screenshot is only digested once, even across watcher/intent paths. */
const processed = new Set<string>();

async function digestScreenshot(shot: RecentScreenshot): Promise<void> {
  if (processed.has(shot.uri)) return;
  processed.add(shot.uri);
  if (processed.size > 40) processed.clear();

  const digest = await extractClipboardOrDocument({ imageUri: shot.uri }).catch(() => null);
  if (!digest) return;

  await recordContextEvent([
    envelope(
      'input.screenshot_shared',
      {
        kind: digest.kind,
        label: redactPII(digest.headline),
        summary: redactPII(digest.safeCloudSummary).slice(0, 140),
        at: new Date(shot.createdAt || Date.now()).toISOString(),
      },
      {},
    ),
  ]);
  showToast(`已识别截图：${digest.headline}`, 'info');
}

export function useScreenshotSense(): void {
  const stopRef = useRef<(() => void) | null>(null);
  const primedRef = useRef(false);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    let cancelled = false;

    const start = async () => {
      if (cancelled || stopRef.current) return;
      if (!useContextStore.getState().settings.shareIntent) return;
      if (!(await hasMediaPermission())) return;

      // Prime only once: a screenshot taken while Muse was backgrounded should
      // still be picked up when the app returns, not skipped as "old".
      if (!primedRef.current) {
        await primeScreenshotCursor();
        primedRef.current = true;
      }
      if (cancelled) return;

      stopRef.current = watchScreenshots((shot) => {
        void digestScreenshot(shot);
      });

      const url = await Linking.getInitialURL().catch(() => null);
      if (url?.includes('intent=screen-capture')) {
        const shot = await findLatestScreenshot(Date.now() - 5 * 60_000);
        if (shot) await digestScreenshot(shot);
      }
    };

    void start();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void start();
      } else {
        stopRef.current?.();
        stopRef.current = null;
      }
    });

    return () => {
      cancelled = true;
      stopRef.current?.();
      stopRef.current = null;
      subscription.remove();
    };
  }, []);
}
