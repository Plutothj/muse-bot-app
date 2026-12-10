import { recognizeTextFromUri } from '@/src/services/device/nativeAgent';
import type { LiveContextSnapshot } from '@/src/types/context';

import { extractL0 } from './l0Extractors';
import { redactPII } from './piiRedaction';
import { checkSlmGate, runLocalSlmCompletion } from './slmRuntime';
import { enqueueSlmTask } from './slmTaskQueue';

function parseJsonLoose<T>(raw: string): T | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

// ============================================================================
// 1. Voice Dictation Cleanup + Local Fast-Path Command Router (Section 2.2)
// ============================================================================

export type VoiceRouteResult = {
  cleanedText: string;
  fastAction: 'none' | 'save_idea' | 'set_reminder';
  extractedTitle?: string;
  delayMinutes?: number;
  engine: 'l0' | 'slm';
};

export async function cleanupVoiceAndRoute(rawTranscript: string): Promise<VoiceRouteResult> {
  const trimmed = rawTranscript.trim();
  if (!trimmed) {
    return { cleanedText: '', fastAction: 'none', engine: 'l0' };
  }

  // L0 fast strip of common Chinese speech fillers
  const l0Cleaned = trimmed
    .replace(/^(嗯+|啊+|那个+|就是说+|然后呢?)[，,\s]*/g, '')
    .replace(/[，,\s]*(嗯+|那个+|就是说)[，,\s]*/g, '，')
    .trim();

  const reminderMatch = l0Cleaned.match(/(\d{1,3})\s*分钟后.*?(提醒我|叫我|闹钟)(.*)/);
  if (reminderMatch) {
    return {
      cleanedText: l0Cleaned,
      fastAction: 'set_reminder',
      delayMinutes: Math.max(1, Math.min(720, Number(reminderMatch[1]))),
      extractedTitle: reminderMatch[3]?.replace(/^[：:，,\s]+/, '').trim() || l0Cleaned,
      engine: 'l0',
    };
  }

  const ideaMatch = l0Cleaned.match(/^(?:帮我)?(?:记个|记一条|记录)(?:灵感|想法|备忘)[：:，,\s]*(.+)/);
  if (ideaMatch) {
    return {
      cleanedText: l0Cleaned,
      fastAction: 'save_idea',
      extractedTitle: ideaMatch[1].trim(),
      engine: 'l0',
    };
  }

  const gate = await checkSlmGate();
  if (!gate.ok) {
    return { cleanedText: l0Cleaned, fastAction: 'none', engine: 'l0' };
  }

  try {
    return await enqueueSlmTask({
      priority: 'P0',
      label: '语音口语清洗',
      run: async () => {
        const res = await runLocalSlmCompletion({
          systemPrompt:
            '你是语音转写清洗器。去除口头禅并补全自然标点，同时判断是否属于纯本地快指令（save_idea=记灵感，set_reminder=设几分钟后的提醒，none=普通对话）。只输出JSON：{"cleanedText":"...","fastAction":"none|save_idea|set_reminder","extractedTitle":"","delayMinutes":0}',
          userPrompt: trimmed.slice(0, 320),
          maxTokens: 110,
          timeoutMs: 3_500,
          expectJson: true,
          taskLabel: '语音口语清洗',
        });
        const parsed = parseJsonLoose<Partial<VoiceRouteResult>>(res.text);
        const fastAction =
          parsed?.fastAction === 'save_idea' || parsed?.fastAction === 'set_reminder'
            ? parsed.fastAction
            : 'none';
        return {
          cleanedText: parsed?.cleanedText?.trim() || l0Cleaned,
          fastAction,
          extractedTitle: parsed?.extractedTitle?.trim() || undefined,
          delayMinutes:
            typeof parsed?.delayMinutes === 'number' && parsed.delayMinutes > 0
              ? Math.min(720, Math.round(parsed.delayMinutes))
              : undefined,
          engine: 'slm',
        };
      },
    });
  } catch {
    return { cleanedText: l0Cleaned, fastAction: 'none', engine: 'l0' };
  }
}

// ============================================================================
// 2. Cloud First-Token Bridge & Pre-Send Intent Router (Section 2.3)
// ============================================================================

export type PreSendRouteResult = {
  route: 'local_answer' | 'cloud_with_bridge';
  localAnswer?: string;
  bridgeText?: string;
  prefetchSensors: Array<'location' | 'health' | 'calendar'>;
  engine: 'l0' | 'slm';
};

export async function routeBeforeCloudSend(
  userText: string,
  options: { isOffline?: boolean } = {},
): Promise<PreSendRouteResult> {
  const text = userText.trim();
  const prefetchSensors: Array<'location' | 'health' | 'calendar'> = [];
  if (/(附近|在哪|位置|天气|路线|导航|打车|周边)/.test(text)) prefetchSensors.push('location');
  if (/(睡眠|心率|步数|累|久坐|运动|健康)/.test(text)) prefetchSensors.push('health');
  if (/(日程|会议|明天|今天安排|几点|提醒)/.test(text)) prefetchSensors.push('calendar');

  // If online and explicitly needs tools/live data, skip local_answer and only produce a fast bridge.
  const needsCloud =
    !options.isOffline &&
    (prefetchSensors.length > 0 ||
      /(搜索|查一下|帮我发|邮件|微信|订票|代码|分析|对比|生成|总结这个)/.test(text) ||
      text.length > 90);

  const gate = await checkSlmGate();
  if (!gate.ok) {
    return {
      route: 'cloud_with_bridge',
      bridgeText:
        prefetchSensors.length > 0 ? '我先同步下你手机里的最新状态，马上回复你…' : undefined,
      prefetchSensors,
      engine: 'l0',
    };
  }

  try {
    return await enqueueSlmTask({
      priority: 'P0',
      label: '发前意图路由与首字垫片',
      run: async () => {
        if (needsCloud) {
          const res = await runLocalSlmCompletion({
            systemPrompt:
              '用一句不超过18字的温和中文告诉用户你正在帮他处理这件事（作为等待云端回复的自然过渡语，不要承诺已完成）。只输出JSON：{"bridge":"..."}',
            userPrompt: text.slice(0, 180),
            maxTokens: 48,
            timeoutMs: 2_200,
            expectJson: true,
            taskLabel: '首字垫片',
          });
          const parsed = parseJsonLoose<{ bridge?: string }>(res.text);
          return {
            route: 'cloud_with_bridge',
            bridgeText: parsed?.bridge?.trim() || '我去核对一下相关信息，稍等几秒…',
            prefetchSensors,
            engine: 'slm',
          };
        }

        const res = await runLocalSlmCompletion({
          systemPrompt:
            '判断用户这句话能否纯本地直接回答（仅限简单闲聊、短句改写、基础翻译）。若可以，直接给简洁中文回答（<=80字）；否则返回route=cloud并给一句<=16字自然过渡语。只输出JSON：{"route":"local|cloud","text":"..."}',
          userPrompt: text.slice(0, 200),
          maxTokens: 110,
          timeoutMs: 3_000,
          expectJson: true,
          taskLabel: '端云意图分流',
        });
        const parsed = parseJsonLoose<{ route?: string; text?: string }>(res.text);
        if (parsed?.route === 'local' && parsed.text?.trim()) {
          return {
            route: 'local_answer',
            localAnswer: parsed.text.trim(),
            prefetchSensors: [],
            engine: 'slm',
          };
        }
        return {
          route: 'cloud_with_bridge',
          bridgeText: parsed?.text?.trim() || undefined,
          prefetchSensors,
          engine: 'slm',
        };
      },
    });
  } catch {
    return { route: 'cloud_with_bridge', prefetchSensors, engine: 'l0' };
  }
}

// ============================================================================
// 3. Pre-Send Polish & PII Redaction Check (Section 2.4)
// ============================================================================

export type PolishStyle = 'polite' | 'concise' | 'bullets';

export type DraftAuditResult = {
  polishedText: string;
  redactedPreview: string;
  hasSensitivePii: boolean;
  detectedTypes: string[];
  engine: 'l0' | 'slm';
};

export async function polishDraftAndCheckPii(
  draft: string,
  style?: PolishStyle,
): Promise<DraftAuditResult> {
  const redactedPreview = redactPII(draft);
  const hasSensitivePii = redactedPreview !== draft;
  const detectedTypes = Array.from(
    new Set(
      Array.from(redactedPreview.matchAll(/\[(OTP|PHONE|ID|BANK|EMAIL|ADDR|PERSON)_\d+\]/g)).map(
        (m) => m[1],
      ),
    ),
  );

  if (!style) {
    return {
      polishedText: draft,
      redactedPreview,
      hasSensitivePii,
      detectedTypes,
      engine: 'l0',
    };
  }

  const gate = await checkSlmGate();
  if (!gate.ok) {
    return {
      polishedText: draft,
      redactedPreview,
      hasSensitivePii,
      detectedTypes,
      engine: 'l0',
    };
  }

  const styleHint =
    style === 'polite'
      ? '更礼貌得体，适合发给同事或客户'
      : style === 'concise'
        ? '极简干练，去掉冗余词'
        : '整理成清晰的分条要点';

  try {
    return await enqueueSlmTask({
      priority: 'P0',
      label: '发送前润色',
      run: async () => {
        const res = await runLocalSlmCompletion({
          systemPrompt: `将用户草稿改写得${styleHint}，保留原意与数字，不添加编造信息。只输出改写后的纯文本。`,
          userPrompt: draft.slice(0, 450),
          maxTokens: 180,
          timeoutMs: 4_000,
          expectJson: false,
          taskLabel: '发送前润色',
        });
        const polished = res.text.trim() || draft;
        const polishedRedacted = redactPII(polished);
        return {
          polishedText: polished,
          redactedPreview: polishedRedacted,
          hasSensitivePii: polishedRedacted !== polished || hasSensitivePii,
          detectedTypes,
          engine: 'slm',
        };
      },
    });
  } catch {
    return {
      polishedText: draft,
      redactedPreview,
      hasSensitivePii,
      detectedTypes,
      engine: 'l0',
    };
  }
}

// ============================================================================
// 4. Clipboard / Screenshot / Receipt Local Privacy Structuring (Sections 3.1 & 3.4)
// ============================================================================

export type LocalStructuredExtract = {
  kind: 'event' | 'bill' | 'medical' | 'delivery' | 'note';
  headline: string;
  actionLabel: string;
  /** PII-redacted clean text safe to forward to the cloud if user approves. */
  safeCloudSummary: string;
  fields: Record<string, string>;
  engine: 'l0' | 'slm';
};

export async function extractClipboardOrDocument(input: {
  text?: string;
  imageUri?: string;
}): Promise<LocalStructuredExtract | null> {
  let rawText = input.text?.trim() ?? '';
  if (!rawText && input.imageUri) {
    const ocr = await recognizeTextFromUri(input.imageUri);
    if (!ocr.ok || !ocr.text?.trim()) return null;
    rawText = ocr.text.trim();
  }
  if (rawText.length < 4) return null;

  const safeText = redactPII(rawText);
  const gate = await checkSlmGate();
  if (!gate.ok) {
    return {
      kind: 'note',
      headline: safeText.slice(0, 20),
      actionLabel: '发给 Muse 处理',
      safeCloudSummary: safeText.slice(0, 300),
      fields: {},
      engine: 'l0',
    };
  }

  try {
    return await enqueueSlmTask({
      priority: 'P1',
      label: '端侧文档/剪贴板结构化',
      run: async () => {
        const res = await runLocalSlmCompletion({
          systemPrompt:
            '对已脱敏的文本进行结构化提取。kind只能是event|bill|medical|delivery|note。headline不超过16字，actionLabel不超过12字（如“写入日历”“记一笔账单”“脱敏发云端解读”）。只输出JSON：{"kind":"...","headline":"...","actionLabel":"...","fields":{"key":"val"}}',
          userPrompt: safeText.slice(0, 600),
          maxTokens: 160,
          timeoutMs: 5_000,
          expectJson: true,
          taskLabel: '端侧结构化抽取',
        });
        const parsed = parseJsonLoose<Partial<LocalStructuredExtract>>(res.text);
        if (!parsed?.headline) return null;
        const kind =
          parsed.kind === 'event' ||
          parsed.kind === 'bill' ||
          parsed.kind === 'medical' ||
          parsed.kind === 'delivery'
            ? parsed.kind
            : 'note';
        return {
          kind,
          headline: parsed.headline.slice(0, 24),
          actionLabel: parsed.actionLabel?.slice(0, 16) || '一键处理',
          safeCloudSummary: safeText.slice(0, 500),
          fields: parsed.fields && typeof parsed.fields === 'object' ? parsed.fields : {},
          engine: 'slm',
        };
      },
    });
  } catch {
    return null;
  }
}

// ============================================================================
// 5. Multi-Sensor Local User State Fusion (Section 3.2)
// ============================================================================

export type LocalUserStateEnum =
  | 'deep_focus'
  | 'commuting'
  | 'mild_fatigue'
  | 'late_night_scrolling'
  | 'social_busy'
  | 'idle';

export type FusedUserState = {
  state: LocalUserStateEnum;
  reason: string;
  interruptible: boolean;
  updatedAt: number;
  engine: 'cache' | 'l0' | 'slm';
};

let lastUserStateCache: { fingerprint: string; value: FusedUserState } | null = null;

export async function fuseUserState(input: {
  snapshot: LiveContextSnapshot;
  recentWorkAppMinutes?: number;
  recentEntertainmentAppMinutes?: number;
  unreadNotifications5m?: number;
}): Promise<FusedUserState> {
  const hour = new Date().getHours();
  const sleep = input.snapshot.health?.lastNightSleepHours;
  const sedentary = input.snapshot.motion?.sedentaryMinutes ?? 0;
  const activity = input.snapshot.motion?.currentActivity ?? 'unknown';
  const inMeeting = Boolean(input.snapshot.calendarHint?.isInMeetingNow);
  const unread = input.unreadNotifications5m ?? 0;
  const workMin = input.recentWorkAppMinutes ?? 0;
  const funMin = input.recentEntertainmentAppMinutes ?? 0;

  const fingerprint = `${hour}|${Math.round(sleep ?? 0)}|${Math.floor(sedentary / 30)}|${activity}|${inMeeting}|${Math.floor(unread / 5)}|${Math.floor(workMin / 20)}|${Math.floor(funMin / 20)}`;
  if (
    lastUserStateCache &&
    lastUserStateCache.fingerprint === fingerprint &&
    Date.now() - lastUserStateCache.value.updatedAt < 10 * 60_000
  ) {
    return { ...lastUserStateCache.value, engine: 'cache' };
  }

  // Deterministic L0 rules handle obvious high-confidence states with zero battery cost.
  let l0State: LocalUserStateEnum = 'idle';
  let l0Reason = '状态平稳';
  if (activity === 'automotive' || input.snapshot.location?.placeTag === 'transit') {
    l0State = 'commuting';
    l0Reason = '正在移动或通勤';
  } else if (inMeeting || workMin >= 45) {
    l0State = 'deep_focus';
    l0Reason = inMeeting ? '正在会议中' : '连续使用效率应用';
  } else if (hour >= 23 && funMin >= 25) {
    l0State = 'late_night_scrolling';
    l0Reason = '深夜持续刷屏';
  } else if ((typeof sleep === 'number' && sleep < 6) || sedentary >= 90) {
    l0State = 'mild_fatigue';
    l0Reason = '睡眠偏少或久坐时间较长';
  } else if (unread >= 12) {
    l0State = 'social_busy';
    l0Reason = '短时间消息密集';
  }

  const value: FusedUserState = {
    state: l0State,
    reason: l0Reason,
    interruptible: l0State !== 'deep_focus' && l0State !== 'commuting',
    updatedAt: Date.now(),
    engine: 'l0',
  };
  lastUserStateCache = { fingerprint, value };
  return value;
}

// ============================================================================
// 6. Notification Sliding-Window Rollup (Section 3.3)
// ============================================================================

export type RawNoticeItem = {
  app: string;
  title: string;
  text: string;
  postedAt: number;
};

export type NotificationRollupResult = {
  groupedCount: number;
  summary: string;
  urgent: boolean;
  engine: 'l0' | 'slm';
};

export async function rollupNotificationWindow(
  notices: RawNoticeItem[],
): Promise<NotificationRollupResult | null> {
  if (notices.length === 0) return null;
  const sanitized = notices.slice(0, 25).map((n) => ({
    app: n.app,
    title: redactPII(n.title).slice(0, 32),
    text: redactPII(n.text).slice(0, 80),
  }));

  const urgent = sanitized.some((n) => /(@我|提到你|紧急|验证码|取件码|航班|变更|逾期)/.test(`${n.title} ${n.text}`));

  if (sanitized.length === 1) {
    return {
      groupedCount: 1,
      summary: `${sanitized[0].title}：${sanitized[0].text}`.slice(0, 60),
      urgent,
      engine: 'l0',
    };
  }

  const gate = await checkSlmGate();
  if (!gate.ok) {
    return {
      groupedCount: sanitized.length,
      summary: `收到 ${sanitized.length} 条通知，最新来自「${sanitized[0].title || sanitized[0].app}」`,
      urgent,
      engine: 'l0',
    };
  }

  try {
    return await enqueueSlmTask({
      priority: 'P2',
      label: '通知窗口聚合',
      tag: 'notice-rollup',
      abortPreviousSameTag: true,
      run: async () => {
        const lines = sanitized.map((n) => `[${n.app}] ${n.title}: ${n.text}`).join('\n');
        const res = await runLocalSlmCompletion({
          systemPrompt:
            '把以下几分钟内的多条手机通知合并成1句不超过40字的增量摘要，突出需要用户关注或@他的重点。只输出JSON：{"summary":"...","urgent":true|false}',
          userPrompt: lines.slice(0, 900),
          maxTokens: 96,
          timeoutMs: 4_500,
          expectJson: true,
          taskLabel: '通知窗口聚合',
        });
        const parsed = parseJsonLoose<{ summary?: string; urgent?: boolean }>(res.text);
        if (!parsed?.summary) {
          return {
            groupedCount: sanitized.length,
            summary: `收到 ${sanitized.length} 条通知，主要来自「${sanitized[0].title || sanitized[0].app}」`,
            urgent,
            engine: 'l0',
          };
        }
        return {
          groupedCount: sanitized.length,
          summary: parsed.summary.trim().slice(0, 64),
          urgent: Boolean(parsed.urgent) || urgent,
          engine: 'slm',
        };
      },
    });
  } catch {
    return {
      groupedCount: sanitized.length,
      summary: `收到 ${sanitized.length} 条通知`,
      urgent,
      engine: 'l0',
    };
  }
}

// ============================================================================
// 7. Accessibility Tree Local Compressor & Micro-Step Guard (Section 4.2)
// ============================================================================

export type RawUiNode = {
  id: string;
  role: string;
  text?: string;
  contentDesc?: string;
  clickable?: boolean;
  editable?: boolean;
  bounds?: [number, number, number, number];
};

export type CompressedUiView = {
  /** Compact list of <= 12 interactive targets, PII-redacted, ready for cloud planning. */
  targets: Array<{ id: string; label: string; action: 'click' | 'input' }>;
  /**
   * Up to 8 short non-interactive texts (amounts, order statuses, totals).
   * Dropping these entirely broke "read the screen" tasks, so they ride along
   * redacted and capped instead of being discarded.
   */
  readableTexts: string[];
  /** Local micro-step recommendation when an obvious ad/permission popup blocks the screen. */
  localMicroAction?: { action: 'click'; targetId: string; reason: string };
};

const MAX_READABLE_TEXTS = 8;

export function compressAccessibilityTree(nodes: RawUiNode[]): CompressedUiView {
  const targets: CompressedUiView['targets'] = [];
  const readableTexts: string[] = [];
  const seenTexts = new Set<string>();
  let localMicroAction: CompressedUiView['localMicroAction'];

  for (const node of nodes) {
    const rawLabel = (node.text || node.contentDesc || '').replace(/\s+/g, ' ').trim();
    if (!rawLabel) continue;

    if (!node.clickable && !node.editable) {
      // Static text is what answers "查一下订单金额/快递状态", so keep a short,
      // deduplicated, redacted sample even though it cannot be tapped.
      if (
        readableTexts.length < MAX_READABLE_TEXTS &&
        rawLabel.length >= 2 &&
        rawLabel.length <= 30 &&
        !seenTexts.has(rawLabel)
      ) {
        seenTexts.add(rawLabel);
        readableTexts.push(redactPII(rawLabel));
      }
      continue;
    }

    // Detect obvious dismissible splash ads / popups for 0ms local micro-step closure.
    if (
      !localMicroAction &&
      node.clickable &&
      /^(跳过|跳过广告|关闭广告|暂不更新|以后再说|我知道了)$/.test(rawLabel)
    ) {
      localMicroAction = {
        action: 'click',
        targetId: node.id,
        reason: `本地自动关闭弹窗：${rawLabel}`,
      };
    }

    const safeLabel = redactPII(rawLabel).slice(0, 36);
    if (targets.length < 12) {
      targets.push({
        id: node.id,
        label: safeLabel,
        action: node.editable ? 'input' : 'click',
      });
    }
    // No early break: later static text nodes may still be the only place the
    // order amount / delivery status appears.
  }

  return { targets, readableTexts, localMicroAction };
}
// ============================================================================
// 8. SMS inbox digest (parcel codes / bills / travel / appointments)
// ============================================================================

export type SmsDigestCategory = 'parcel' | 'bill' | 'flight' | 'trip' | 'appointment' | 'other';

export type SmsDigest = {
  category: SmsDigestCategory;
  /** Short label for the local row (<= 24 chars). */
  headline: string;
  /** One-line natural summary (<= 80 chars). */
  summary: string;
  code?: string;
  amount?: string;
  flight?: string;
  /** Human date/time phrase found in the message ("明天 14:00"). */
  dateText?: string;
  sender?: string;
  engine: 'l0' | 'slm';
};

const SMS_CATEGORIES = new Set<SmsDigestCategory>([
  'parcel',
  'bill',
  'flight',
  'trip',
  'appointment',
  'other',
]);

/**
 * Turns one non-OTP inbox message into a structured digest.
 *
 * Deterministic L0 runs first: a parcel code or bank debit needs no model. Only
 * "other" text (rail tickets, hospital bookings, service notices) reaches
 * Qwen3, and even then the L0 result is the fallback. OTP messages are already
 * filtered in Kotlin; the guard here is a second belt.
 */
export async function extractSmsDigest(
  input: {
    address: string;
    body: string;
  },
  options: { allowSlm?: boolean } = {},
): Promise<SmsDigest | null> {
  const body = input.body.trim();
  if (body.length < 4) return null;

  const l0 = extractL0({ text: body, app: 'sms' });
  if (l0.category === 'otp') return null;

  const l0Category: SmsDigestCategory =
    l0.category === 'parcel' || l0.category === 'bill' || l0.category === 'flight'
      ? l0.category
      : 'other';

  const base: SmsDigest = {
    category: l0Category,
    headline: (l0.title ?? body).replace(/\s+/g, ' ').slice(0, 24),
    summary: body.replace(/\s+/g, ' ').slice(0, 80),
    code: l0.code,
    amount: l0.amount,
    flight: l0.flight,
    sender: input.address,
    engine: 'l0',
  };

  // Transactional SMS is already fully understood by L0; skip the model.
  if (l0Category !== 'other') return base;

  if (options.allowSlm === false) return base;

  const gate = await checkSlmGate();
  if (!gate.ok) return base;

  try {
    return await enqueueSlmTask({
      priority: 'P2',
      label: '短信摘要提取',
      tag: 'sms-digest',
      run: async () => {
        const res = await runLocalSlmCompletion({
          systemPrompt:
            '把这条短信整理成严格 JSON：{"category":"parcel|bill|flight|trip|appointment|other","headline":"不超过16字","summary":"不超过50字","code":"","amount":"","flight":"","dateText":""}。快递取件码=parcel，银行动账/还款/账单=bill，航班=flight，高铁/火车/行程=trip，医院挂号/预约=appointment，其余=other。验证码短信返回other。只输出JSON。',
          userPrompt: `发送方：${input.address.slice(0, 40)}\n内容：${body.slice(0, 400)}`,
          maxTokens: 140,
          timeoutMs: 4_000,
          expectJson: true,
          taskLabel: '短信摘要提取',
        });
        const parsed = parseJsonLoose<Partial<SmsDigest>>(res.text);
        if (!parsed) return base;

        const category =
          typeof parsed.category === 'string' && SMS_CATEGORIES.has(parsed.category as SmsDigestCategory)
            ? (parsed.category as SmsDigestCategory)
            : base.category;

        return {
          category,
          headline: (parsed.headline?.trim() || base.headline).slice(0, 24),
          summary: (parsed.summary?.trim() || base.summary).slice(0, 80),
          code: parsed.code?.trim() || base.code,
          amount: parsed.amount?.trim() || base.amount,
          flight: parsed.flight?.trim() || base.flight,
          dateText: parsed.dateText?.trim() || undefined,
          sender: input.address,
          engine: 'slm' as const,
        };
      },
    });
  } catch {
    return base;
  }
}
