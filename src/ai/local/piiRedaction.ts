/**
 * Local PII shield (L0).
 *
 * The cloud model may reason over a bill, a screenshot transcript or a chat
 * line, but it never needs the real phone number, ID or address. This module
 * replaces those values with stable placeholders before a request leaves the
 * device, and restores them in the UI and in device-tool arguments.
 *
 * Mapping rule: placeholders live in process memory only. They are never
 * uploaded, never written to SQLite and never logged. That is the point — a
 * leaked server database contains `[PHONE_1]`, not the user's number. It also
 * means a mapping is lost on app restart, which is acceptable for a privacy
 * shield; the server may then see an unresolved placeholder in old history.
 *
 * Deliberately conservative: bank cards must pass Luhn, ID cards must pass the
 * GB 11643 checksum, and names are only redacted behind an explicit label
 * (`联系人：张三`). A false positive hides an amount the user wanted to ask
 * about; a false negative leaks a number. Both matter, so the rules favour
 * precision for numeric IDs and explicit labels for names.
 */

export type PiiKind = 'OTP' | 'PHONE' | 'ID' | 'BANK' | 'EMAIL' | 'ADDR' | 'PERSON';

const valuesByKind = new Map<PiiKind, Map<string, string>>();
const reverse = new Map<string, string>();
const counters = new Map<PiiKind, number>();

const PLACEHOLDER_RE = /\[(?:OTP|PHONE|ID|BANK|EMAIL|ADDR|PERSON)_\d+\]/g;

function nextPlaceholder(kind: PiiKind, value: string): string {
  let byValue = valuesByKind.get(kind);
  if (!byValue) {
    byValue = new Map();
    valuesByKind.set(kind, byValue);
  }
  const existing = byValue.get(value);
  if (existing) return existing;

  const next = (counters.get(kind) ?? 0) + 1;
  counters.set(kind, next);
  const token = `[${kind}_${next}]`;
  byValue.set(value, token);
  reverse.set(token, value);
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
  let out = text;

  // OTP first: a 6-digit code in "验证码：482913" must not be mistaken for an
  // amount or a fragment of a longer number.
  out = out.replace(OTP_RE, (_match, prefix: string, code: string) => {
    return `${prefix}${mask('OTP', code)}`;
  });

  out = out.replace(ID_RE, (match, prefix: string, id: string) => {
    return isValidIdCard(id) ? `${prefix}${mask('ID', id)}` : match;
  });

  out = out.replace(BANK_RE, (match, prefix: string, raw: string) => {
    const digits = raw.replace(/\D/g, '');
    if (!isValidBankCard(digits)) return match;
    // Preserve the exact spacing so restore() gives back what the user sent.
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
  if (!text || !reverse.size) return text;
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

/** Test/logout hook; the production path never needs to clear proactively. */
export function clearPIIMappings(): void {
  valuesByKind.clear();
  reverse.clear();
  counters.clear();
}
