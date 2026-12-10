import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { extractSmsDigest } from '@/src/ai/local/localIntelligenceHub';
import { redactPII } from '@/src/ai/local/piiRedaction';
import {
  listLocalNotifications,
  upsertLocalNotifications,
  type LocalNotificationRecord,
} from '@/src/db/localNotifications';
import { envelope } from '@/src/services/context/ContextEngine';
import { recordContextEvent } from '@/src/services/context/ContextSync';
import { hasReadSmsPermission, readRecentSms } from '@/src/services/device/nativeAgent';

/**
 * Foreground SMS ingestion for the local extraction pipeline.
 *
 * SMS is where parcel pickup codes, bank debits and rail/flight changes actually
 * arrive: the notification shade truncates long bodies and forgets history once
 * cleared. Every body is read on-device, digested by L0/Qwen3 and stored in
 * `local_notifications`; only redacted atomic facts are shared with the cloud
 * Proactive Butler.
 *
 * Verification-code SMS never reaches this hook — SmsReaderHelper drops them in
 * Kotlin before the bridge returns.
 */

/**
 * One inbox check per hour while foregrounded. SMS is not a live feed: the
 * first tick after launch still catches up on the last 7 days, and a new
 * message is picked up on the next launch/foreground anyway. 5 minutes was
 * pure battery burn for a query whose content barely changes.
 */
const POLL_MS = 60 * 60_000;
const LOOKBACK_MS = 7 * 24 * 3_600_000;
/** Model calls per tick; the rest still get the deterministic L0 digest. */
const MAX_SLM_DIGESTS = 3;
/** Categories worth storing locally and sharing with the butler. */
const KEEP_CATEGORIES = new Set(['parcel', 'bill', 'flight', 'trip', 'appointment']);

export function useLocalSmsIngest(): void {
  useEffect(() => {
    if (Platform.OS !== 'android') return;

    const seen = new Set<string>();
    let seeded = false;
    let busy = false;
    let sinceMs = 0;

    const sync = async () => {
      if (busy || AppState.currentState !== 'active') return;
      busy = true;
      try {
        if (!(await hasReadSmsPermission())) return;

        // Persistent dedupe: a restart must not re-digest the same inbox.
        if (!seeded) {
          const existing = await listLocalNotifications(200).catch(() => []);
          for (const record of existing) seen.add(record.id);
          seeded = true;
        }

        const result = await readRecentSms(30, sinceMs || Date.now() - LOOKBACK_MS);
        if (!result.ok) return;

        let slmCalls = 0;
        let newest = sinceMs;
        const records: LocalNotificationRecord[] = [];

        for (const item of result.items) {
          if (item.date > newest) newest = item.date;
          const id = `sms-${item.id}`;
          if (!item.id || seen.has(id)) continue;
          seen.add(id);

          const digest = await extractSmsDigest(
            { address: item.address, body: item.body },
            { allowSlm: slmCalls < MAX_SLM_DIGESTS },
          );
          if (digest?.engine === 'slm') slmCalls += 1;
          if (!digest || !KEEP_CATEGORIES.has(digest.category)) continue;

          records.push({
            id,
            notificationKey: id,
            app: 'sms',
            title: digest.headline,
            text: item.body,
            category: digest.category as LocalNotificationRecord['category'],
            importance: 'normal',
            payload: digest,
            postedAt: new Date(item.date || Date.now()).toISOString(),
          });
        }

        sinceMs = newest;

        if (records.length === 0) return;
        await upsertLocalNotifications(records);

        // Share redacted atomic facts only; raw SMS bodies stay in SQLite.
        recordContextEvent(
          records.slice(0, 3).map((record) => {
            const payload = (record.payload ?? {}) as {
              code?: string;
              amount?: string;
              flight?: string;
              dateText?: string;
              summary?: string;
            };
            return envelope(
              'notice.extracted',
              {
                category: record.category,
                importance: record.importance,
                app: 'sms',
                source: 'sms',
                title: record.title ? redactPII(record.title) : undefined,
                summary: redactPII(payload.summary ?? record.text).slice(0, 140),
                code: payload.code,
                amount: payload.amount,
                flight: payload.flight,
                dateText: payload.dateText,
                postedAt: record.postedAt,
              },
              {},
            );
          }),
        );
      } catch (error) {
        console.warn('[localSms] ingestion failed', error);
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
