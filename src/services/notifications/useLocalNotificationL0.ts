import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { extractL0, type L0Extraction } from '@/src/ai/local/l0Extractors';
import { upsertLocalNotifications, type LocalNotificationRecord } from '@/src/db/localNotifications';
import { hasNotificationAccess, listRecentNotifications } from '@/src/services/device/nativeAgent';

/**
 * Foreground L0 ingestion for the notification shade.
 *
 * The native listener keeps a short in-memory window of recent notifications;
 * this hook drains it while the app is alive and writes only the extracted
 * fields to local SQLite. Raw text is never queued for cloud sync.
 *
 * Background delivery is intentionally not attempted in Phase 1: the listener
 * caches, and the next foreground drains it. Phase 3 can move this into a
 * WorkManager job together with the local model.
 */

const POLL_MS = 30_000;
const KEEP_CATEGORIES = new Set<L0Extraction['category']>(['otp', 'parcel', 'bill', 'flight']);

export function useLocalNotificationL0(): void {
  useEffect(() => {
    if (Platform.OS !== 'android') return;

    const seen = new Set<string>();
    let busy = false;

    const sync = async () => {
      if (busy || AppState.currentState !== 'active') return;
      busy = true;
      try {
        if (!(await hasNotificationAccess())) return;
        const items = await listRecentNotifications();
        const records: LocalNotificationRecord[] = [];

        for (const item of items) {
          const postedAt = Number.isFinite(item.postedAt) ? item.postedAt : Date.now();
          const id = `${item.key}:${postedAt}`;
          if (seen.has(id)) continue;
          seen.add(id);

          const extracted = extractL0({
            text: item.text,
            title: item.title,
            app: item.app,
          });
          if (!KEEP_CATEGORIES.has(extracted.category)) continue;

          records.push({
            id,
            notificationKey: item.key,
            app: item.app,
            title: item.title || undefined,
            text: item.text,
            category: extracted.category,
            importance: extracted.importance,
            payload: extracted,
            postedAt: new Date(postedAt).toISOString(),
          });
        }

        if (records.length > 0) {
          await upsertLocalNotifications(records);
          console.log(`[localL0] stored ${records.length} notification(s)`);
        }

        // A long-lived process sees hundreds of notifications; keeping every id
        // forever would leak. The DB stays the source of truth after a restart.
        if (seen.size > 600) seen.clear();
      } catch (error) {
        console.warn('[localL0] notification sync failed', error);
      } finally {
        busy = false;
      }
    };

    void sync();
    const timer = setInterval(() => {
      void sync();
    }, POLL_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void sync();
    });

    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
}
