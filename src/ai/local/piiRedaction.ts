/**
 * Local PII shield (L0) with device-only persistence.
 *
 * The cloud model and Proactive Brain may reason over bills, missed calls,
 * cleaned notification summaries, and screenshot OCR, but they never receive
 * the user's raw phone numbers, IDs, bank cards, OTPs or addresses. This module
 * replaces sensitive values with stable placeholders (`[PHONE_1]`, `[PERSON_1]`,
 * etc.) before any payload leaves the phone, and restores them transparently on
 * device in chat bubbles, notifications, approval cards, and native tool args.
 *
 * Device-only persistence: mappings are stored solely in local MMKV with a
 * 30-day rolling TTL and NEVER uploaded or logged. This ensures that when the
 * Proactive Brain sends back `[PERSON_1]` hours later (or after an app restart),
 * the phone still restores the real contact name seamlessly.
 */

export type PiiKind = 'OTP' | 'PHONE' | 'ID' | 'BANK' | 'EMAIL' | 'ADDR' | 'PERSON';

type PersistedEntry = {
  kind: PiiKind;
  value: string;
  token: string;
  updatedAt: number;
};

type PersistedPayload = {
  counters: Partial<Record<PiiKind, number>>;
  entries: PersistedEntry[];
};

const STORAGE_KEY = 'muse-pii-map-v1';
const TTL_MS = 30 * 24 * 3600_000;
const MAX_ENTRIES = 500;

const valuesByKind = new Map<PiiKind, Map<string, string>>();
const reverse = new Map<string, string>();
const counters = new Map<PiiKind, number>();
const entryTimestamps = new Map<string, number>();

let hydrated = false;

function getKv(): { getString: (k: string) => string | undefined; set: (k: string, v: string) => void; remove: (k: string) => void } | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { createMMKV } = require('react-native-mmkv') as typeof import('react-native-mmkv');
    return createMMKV({ id: 'muse-pii-shield' });
  } catch {
    return null;
  }
}

function hydrateOnce(): void {
  if (hydrated) return;
  hydrated = true;
  const kv = getKv();
  if (!kv) return;
  try {
    const raw = kv.getString(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as PersistedPayload;
    const now = Date.now();
    if (parsed.counters) {
      for (const [kind, count] of Object.entries(parsed.counters)) {
        if (typeof count === 'number' && Number.isFinite(count)) {
          counters.set(kind as PiiKind, count);
        }
      }
    }
    const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
    for (const entry of entries) {
      if (!entry?.kind || !entry?.value || !entry?.token) continue;
      if (now - (entry.updatedAt ?? 0) > TTL_MS) continue;
      let byValue = valuesByKind.get(entry.kind);
      if (!byValue) {
        byValue = new Map();
        valuesByKind.set(entry.kind, byValue);
      }
      byValue.set(entry.value, entry.token);
      reverse.set(entry.token, entry.value);
      entryTimestamps.set(entry.token, entry.updatedAt ?? now);
    }
  } catch {
    // Corrupt local cache must never break the shield; start fresh cleanly.
  }
}

function persistMappings(): void {
  const kv = getKv();
  if (!kv) return;
  try {
    const now = Date.now();
    const all: PersistedEntry[] = [];
    for (const [kind, byValue] of valuesByKind.entries()) {
      // Never persist OTPs to disk at all; they are strictly ephemeral.
      if (kind === 'OTP') continue;
      for (const [value, token] of byValue.entries()) {
        const ts = entryTimestamps.get(token) ?? now;
        if (now - ts <= TTL_MS) {
          all.push({ kind, value, token, updatedAt: ts });
        }
      }
    }
    const trimmed = all
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_ENTRIES);
    const countersObj: Partial<Record<PiiKind, number>> = {};
    for (const [k, v] of counters.entries()) {
      if (k !== 'OTP') countersObj[k] = v;
    }
    kv.set(STORAGE_KEY, JSON.stringify({ counters: countersObj, entries: trimmed }));
  } catch {
    // Persistence is best-effort.
  }
}

const PLACEHOLDER_RE = /\[(?:OTP|PHONE|ID|BANK|EMAIL|ADDR|PERSON)_\d+\]/g;

function nextPlaceholder(kind: PiiKind, value: string): string {
  hydrateOnce();
  let byValue = valuesByKind.get(kind);
  if (!byValue) {
    byValue = new Map();
    valuesByKind.set(kind, byValue);
  }
  const existing = byValue.get(value);
  if (existing) {
    entryTimestamps.set(existing, Date.now());
    return existing;
  }

  const next = (counters.get(kind) ?? 0) + 1;
  counters.set(kind, next);
  const token = `[${kind}_${next}]`;
  byValue.set(value, token);
  reverse.set(token, value);
  entryTimestamps.set(token, Date.now());
  if (kind !== 'OTP') persistMappings();
  return token;
}

/** GB 11643-1999 checksum; a random 18-digit order number is rejected. */
function isValidIdCard(value: string): boolean {
  if (!/^\d{17}[\dXx]$/.test(value)) return false;
  const year = Number(value.slice(6, 10));
  const month = Number(value.slice(10, 12));
  const day = Number(value.slice(12, 14));
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const checkCodes = '10X98765432';
  let sum = 0;
  for (let index = 0; index < 17; index += 1) {
    sum += Number(value[index]) * weights[index];
  }
  return checkCodes[sum % 11] === value[17].toUpperCase();
}

/** Luhn check for 16–19 digit bank cards. */
function isValidBankCard(digits: string): boolean {
  if (digits.length < 16 || digits.length > 19) return false;
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = Number(digits[index]);
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

const OTP_RE =
  /((?:验证码|校验码|动态码|一次性密码|OTP|verification\s*code)[^0-9]{0,10})(\d{4,8})(?!\d)/gi;
const ID_RE = /(^|[^\d])(\d{17}[\dXx])(?!\d)/g;
const BANK_RE = /(^|[^\d])((?:\d[ -]?){15,19})(?=\D|$)/g;
const PHONE_RE = /(^|[^\d])((?:\+?86[-\s]?)?1[3-9]\d{9})(?!\d)/g;
const EMAIL_RE = /(^|[^\w.+-])([\w.+-]+@[\w-]+\.[\w.-]+)/g;
const ADDRESS_RE =
  /([\u4e00-\u9fa5]{2,}(?:省|市|区|县)[\u4e00-\u9fa5\d]{0,15}(?:路|街|道|巷|弄)[\u4e00-\u9fa5\d]{0,20}(?:号|栋|号楼|室|单元)[\u4e00-\u9fa5\d\-]{0,10})/g;
const LABELED_NAME_RE =
  /((?:姓名|收货人|联系人|持卡人|预订人|客户)[:：\s]*)([\u4e00-\u9fa5]{2,4})/g;

function mask(kind: PiiKind, value: string): string {
  return nextPlaceholder(kind, value);
}

/** Masks an explicit person name or phone peer (e.g. missed call caller). */
export function maskPeerIdentifier(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '未知联系人';
  if (/^\+?[\d\s\-()]{6,}$/.test(trimmed)) {
    return mask('PHONE', trimmed);
  }
  return mask('PERSON', trimmed);
}

/**
 * Contact-search output uses `张三：138…` without a field label. Called only
 * for that tool's result, so the narrow name pattern cannot touch chat text.
 */
export function redactContactNames(message: string): string {
  return message.replace(/(^|[；·])([\u4e00-\u9fa5]{2,6})：/g, (_match, prefix, name) => {
    return `${prefix}${mask('PERSON', name)}：`;
  });
}

/** Replaces PII in `text` with stable placeholders. Idempotent. */
export function redactPII(text: string): string {
  if (!text) return text;
  hydrateOnce();
  let out = text;

  out = out.replace(OTP_RE, (_match, prefix: string, code: string) => {
    return `${prefix}${mask('OTP', code)}`;
  });

  out = out.replace(ID_RE, (match, prefix: string, id: string) => {
    return isValidIdCard(id) ? `${prefix}${mask('ID', id)}` : match;
  });

  out = out.replace(BANK_RE, (match, prefix: string, raw: string) => {
    const digits = raw.replace(/\D/g, '');
    if (!isValidBankCard(digits)) return match;
    return `${prefix}${mask('BANK', raw.trim())}`;
  });

  out = out.replace(PHONE_RE, (_match, prefix: string, phone: string) => {
    return `${prefix}${mask('PHONE', phone)}`;
  });

  out = out.replace(EMAIL_RE, (_match, prefix: string, email: string) => {
    return `${prefix}${mask('EMAIL', email)}`;
  });

  out = out.replace(ADDRESS_RE, (_match, address: string) => {
    return mask('ADDR', address);
  });

  out = out.replace(LABELED_NAME_RE, (_match, label: string, name: string) => {
    return `${label}${mask('PERSON', name)}`;
  });

  return out;
}

/** Restores every known placeholder in `text`. Unknown tokens are untouched. */
export function restorePII(text: string): string {
  if (!text) return text;
  hydrateOnce();
  if (!reverse.size) return text;
  return text.replace(PLACEHOLDER_RE, (token) => reverse.get(token) ?? token);
}

/** Deep restore for device-tool arguments before they reach native code. */
export function restorePIIValue<T>(value: T): T {
  if (typeof value === 'string') return restorePII(value) as T;
  if (Array.isArray(value)) return value.map((item) => restorePIIValue(item)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = restorePIIValue(item);
    return out as T;
  }
  return value;
}

/** Clears both in-memory and local disk PII mappings (logout / reset). */
export function clearPIIMappings(): void {
  valuesByKind.clear();
  reverse.clear();
  counters.clear();
  entryTimestamps.clear();
  hydrated = true;
  try {
    getKv()?.remove(STORAGE_KEY);
  } catch {
    // Non-fatal.
  }
}
