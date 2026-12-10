import Constants from 'expo-constants';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { extractL0, type L0Extraction } from '@/src/ai/local/l0Extractors';
import { localAIEngine } from '@/src/ai/local/localAIEngine';
import { rollupNotificationWindow } from '@/src/ai/local/localIntelligenceHub';
import { redactPII } from '@/src/ai/local/piiRedaction';
import { upsertLocalNotifications, type LocalNotificationRecord } from '@/src/db/localNotifications';
import { envelope } from '@/src/services/context/ContextEngine';
import { recordContextEvent } from '@/src/services/context/ContextSync';
import { hasNotificationAccess, listRecentNotifications } from '@/src/services/device/nativeAgent';

/**
 * Foreground L0 + L2 on-device ingestion for the notification shade.
 *
 * The native listener keeps a short in-memory window of recent notifications;
 * this hook drains it while the app is alive and routes each item through:
 *   1. L0 regex (< 2ms): OTP, standard parcel codes, bills, flights, promo filter.
 *   2. L2 local SLM (`Qwen3 0.6B`, when installed & enabled): extracts
 *      non-standard notifications ("明天十点评审改到 302 会议室", non-standard
 *      pickup notices) locally with zero raw text ever leaving the phone.
 *
 * Extracted rows land in local SQLite (`local_notifications`), where geofence
 * arrival rules read real pickup codes locally without uploading notification text.
 */

const POLL_MS = 30_000;
const KEEP_CATEGORIES = new Set<L0Extraction['category']>(['otp', 'parcel', 'bill', 'flight']);

/** Our own foreground-service notice ("Muse 正在后台待命") is never a task. */
const SELF_PACKAGE = Constants.expoConfig?.android?.package;

/**
 * System chrome that never carries an actionable task: Samsung edge lighting /
 * screenshot toasts and screen recordings. Running these through L0 + the local
 * SLM only burns battery and fills the run log with meaningless "other" rows.
 */
const NOISE_TEXT_RE = /(edge lighting|屏幕截图已保存|截图已保存|屏幕录制)/i;

function isNoiseNotification(item: {
  app: string;
  title: string;
  text: string;
  ongoing?: boolean;
}): boolean {
  // Sticky notices (foreground services, music players, downloads) describe a
  // state, not a task, and would otherwise wake the SLM on every poll.
  if (item.ongoing) return true;
  if (SELF_PACKAGE && item.app === SELF_PACKAGE) return true;
  return NOISE_TEXT_RE.test(`${item.title ?? ''}\n${item.text ?? ''}`);
}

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
        let slmCallsThisTick = 0;

        for (const item of items) {
          const postedAt = Number.isFinite(item.postedAt) ? item.postedAt : Date.now();
          const id = `${item.key}:${postedAt}`;
          if (seen.has(id)) continue;
          seen.add(id);

          if (isNoiseNotification(item)) continue;

          let extracted = extractL0({
            text: item.text,
            title: item.title,
            app: item.app,
          });

          // For non-standard, non-promo notifications that L0 didn't classify,
          // let the on-device SLM try structured extraction (capped per tick for battery).
          if (
            extracted.category === 'other' &&
            !extracted.promotional &&
            slmCallsThisTick < 2
          ) {
            const combined = [item.title, item.text].filter(Boolean).join('\n').trim();
            if (combined.length >= 10) {
              slmCallsThisTick += 1;
              try {
                const res = await localAIEngine.runStructuredTask<L0Extraction>(
                  'notification_extract',
                  combined,
                  {
                    preferLocal: true,
                    allowCloudFallback: false,
                    timeoutMs: 4_500,
                    triggerSource: '系统通知感知',
                  },
                );
                if (res.data) extracted = res.data;
              } catch {
                // Keep L0 result cleanly.
              }
            }
          }

          // Keep transactional categories OR high-importance non-promo notices found by SLM.
          const shouldKeep =
            KEEP_CATEGORIES.has(extracted.category) ||
            (!extracted.promotional && extracted.importance === 'high');
          if (!shouldKeep) continue;

          records.push({
            id,
            notificationKey: item.key,
            app: item.app,
            title: extracted.title || item.title || undefined,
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

          // Emit PII-shielded atomic events for non-OTP, non-promo items so the
          // cloud Proactive Brain can cross-reference parcels, flights, bills or
          // schedule changes with calendar, location, and long-term memory.
          const shareable = records.filter(
            (r) =>
              r.category !== 'otp' &&
              r.category !== 'promo' &&
              (r.importance === 'high' ||
                r.category === 'parcel' ||
                r.category === 'flight' ||
                r.category === 'bill'),
          );
          if (shareable.length > 0) {
            if (shareable.length >= 2) {
              // A burst is one thing the user needs to know, not N rows: merge
              // the window into one incremental summary (v2 spec 3.3). The raw
              // text never leaves the phone; the engine redacts before returning.
              const rollup = await rollupNotificationWindow(
                shareable.map((r) => ({
                  app: r.app,
                  title: r.title ?? '',
                  text: r.text,
                  postedAt: Date.parse(r.postedAt) || Date.now(),
                })),
              ).catch(() => null);
              if (rollup) {
                recordContextEvent([
                  envelope(
                    'notice.rollup',
                    {
                      count: rollup.groupedCount,
                      summary: rollup.summary,
                      urgent: rollup.urgent,
                      engine: rollup.engine,
                    },
                    {},
                  ),
                ]);
              }
            } else {
              const events = shareable.map((r) => {
                const payload = (r.payload ?? {}) as Partial<L0Extraction>;
                return envelope(
                  'notice.extracted',
                  {
                    category: r.category,
                    importance: r.importance,
                    app: r.app,
                    title: r.title ? redactPII(r.title) : undefined,
                    summary: redactPII(r.text).slice(0, 140),
                    code: payload.code,
                    amount: payload.amount,
                    merchant: payload.merchant ? redactPII(payload.merchant) : undefined,
                    flight: payload.flight,
                    postedAt: r.postedAt,
                  },
                  {},
                );
              });
              recordContextEvent(events);
            }
          }
        }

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
