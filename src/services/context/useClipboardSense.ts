import * as Clipboard from 'expo-clipboard';
import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';

import { redactPII } from '@/src/ai/local/piiRedaction';
import { envelope } from '@/src/services/context/ContextEngine';
import { recordContextEvent } from '@/src/services/context/ContextSync';
import { useContextStore } from '@/src/store/useContextStore';

/**
 * Foreground clipboard sensing for proactive reasoning.
 *
 * Android 10+ only restricts clipboard reads for apps that are not in focus, so
 * opening Muse is exactly when this may run. The raw clipboard never leaves the
 * phone: it is classified locally and only a redacted structured fact (parcel
 * code / flight / amount / URL host) is emitted as a context event. OTP- or
 * password-shaped content is dropped entirely, and generic text stays in the
 * composer capsule path where the user must tap before anything is shared.
 */

const OTP_RE = /(验证码|校验码|动态码|一次性密码|登录码|OTP|verification\s*code|password|密码)/i;
const URL_RE = /^https?:\/\/([^\s/?#]+)/i;
const PARCEL_RE = /(?:取件码|取货码|取件号|取货号)[:：\s]*([A-Za-z0-9-]{4,12})/i;
const FLIGHT_RE = /\b(CA|MU|CZ|HU|ZH|MF|3U|9C|HO)\s?(\d{3,4})\b/i;
const BILL_RE =
  /(?:合计|总计|实付|支付成功|交易金额|金额|扣款|支出|收入)[^\d¥￥]{0,10}[¥￥]?\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)/;

/** Same content within this window is not re-emitted (foreground toggles). */
const EMIT_COOLDOWN_MS = 30 * 60_000;

type ClipboardFact = {
  kind: 'parcel' | 'flight' | 'bill' | 'url';
  match?: string;
  amount?: string;
  summary: string;
};

function classifyClipboard(text: string): ClipboardFact | null {
  const parcel = text.match(PARCEL_RE);
  if (parcel?.[1]) {
    return {
      kind: 'parcel',
      match: parcel[1].toUpperCase(),
      summary: redactPII(text).slice(0, 120),
    };
  }
  const flight = text.match(FLIGHT_RE);
  if (flight?.[1] && flight[2]) {
    return {
      kind: 'flight',
      match: `${flight[1].toUpperCase()}${flight[2]}`,
      summary: redactPII(text).slice(0, 120),
    };
  }
  const amount = text.match(BILL_RE);
  if (amount?.[1]) {
    return {
      kind: 'bill',
      amount: amount[1].replace(/,/g, ''),
      summary: redactPII(text).slice(0, 120),
    };
  }
  const url = text.match(URL_RE);
  if (url?.[1]) {
    // Host only: paths and query strings can carry tokens.
    const host = url[1].toLowerCase();
    return { kind: 'url', match: host, summary: `链接：${host}` };
  }
  return null;
}

export function useClipboardSense(): void {
  const lastRef = useRef<{ hash: string; at: number } | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    let busy = false;

    const sense = async () => {
      if (busy || AppState.currentState !== 'active') return;
      if (!useContextStore.getState().settings.clipboard) return;
      busy = true;
      try {
        const hasString = await Clipboard.hasStringAsync().catch(() => false);
        if (!hasString) return;
        const text = (await Clipboard.getStringAsync().catch(() => '')).trim();
        if (text.length < 4) return;
        if (OTP_RE.test(text)) return;

        const fact = classifyClipboard(text);
        if (!fact) return;

        const hash = `${fact.kind}:${fact.match ?? ''}:${fact.amount ?? ''}`;
        const now = Date.now();
        const last = lastRef.current;
        if (last && last.hash === hash && now - last.at < EMIT_COOLDOWN_MS) return;
        lastRef.current = { hash, at: now };

        await recordContextEvent([
          envelope(
            'input.clipboard_detected',
            {
              kind: fact.kind,
              match: fact.match,
              amount: fact.amount,
              summary: fact.summary,
              length: text.length,
            },
            {},
          ),
        ]);
      } catch (error) {
        console.warn('[clipboard] sensing failed', error);
      } finally {
        busy = false;
      }
    };

    void sense();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void sense();
    });
    return () => subscription.remove();
  }, []);
}
