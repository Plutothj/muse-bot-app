/**
 * L0 extraction: deterministic, sub-millisecond rules for the notification
 * stream and short shared text.
 *
 * This is the local funnel before any cloud model: a verification code, a
 * parcel pickup code or a bank debit can be understood without uploading the
 * notification. L0 never calls a model and never touches the network.
 *
 * The output is intentionally small — category, importance and the handful of
 * fields the app can act on. Raw notification text stays on the phone.
 */

export type L0Category =
  | 'otp'
  | 'parcel'
  | 'bill'
  | 'flight'
  /** Rail / intercity travel, produced by the SMS digest extractor. */
  | 'trip'
  /** Hospital / appointment notices, produced by the SMS digest extractor. */
  | 'appointment'
  | 'promo'
  | 'chat'
  | 'other';
export type L0Importance = 'high' | 'normal' | 'low';

export type L0Extraction = {
  category: L0Category;
  importance: L0Importance;
  promotional: boolean;
  /** Short label suitable for a local card; falls back to the first line. */
  title?: string;
  code?: string;
  amount?: string;
  currency?: string;
  merchant?: string;
  flight?: string;
  address?: string;
};

const OTP_CONTEXT = /(验证码|校验码|动态码|一次性密码|OTP|verification\s*code|security\s*code)/i;
const OTP_CODE = /(?:验证码|校验码|动态码|一次性密码|OTP|verification\s*code|security\s*code)[^0-9]{0,10}(\d{4,8})(?!\d)/i;

const PARCEL_CONTEXT = /(取件码|取货码|快递柜|快递|丰巢|驿站|菜鸟|包裹|运单|待取)/;
const PARCEL_CODE = /(?:取件码|取货码|取件号|取货号)[:：\s]*([A-Za-z0-9-]{4,12})/i;

const BILL_CONTEXT = /(合计|总计|实付|支付成功|交易金额|消费|扣款|支出|收入|账单|已支付)/;
const BILL_AMOUNT =
  /(?:合计|总计|实付|交易金额|金额|支付|消费|扣款|支出|收入)[^\d¥￥]{0,10}[¥￥]?\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)\s*(元)?/;
const BILL_MERCHANT = /(?:商户|商家|收款方|付款给)[:：\s]*([^\s，,。；;]{2,24})/;

const FLIGHT_RE =
  /(?:航班|登机|起飞|值机|flight)[^\n]{0,24}?\b(CA|MU|CZ|HU|ZH|MF|3U|9C|HO)\s?(\d{3,4})\b/i;

const PROMO_RE = /(优惠|促销|广告|退订|活动|折扣|领券|限时|福利|秒杀|红包|满减|会员日|直播)/;

const CHAT_APPS = new Set([
  'com.tencent.mm',
  'com.android.mms',
  'com.samsung.android.messaging',
  'com.whatsapp',
  'org.telegram.messenger',
]);

function firstLine(text: string): string | undefined {
  const line = text
    .split(/\n+/)
    .map((item) => item.trim())
    .find(Boolean);
  return line ? line.slice(0, 80) : undefined;
}

export function extractVerificationCode(text: string): string | undefined {
  if (!OTP_CONTEXT.test(text)) return undefined;
  const match = text.match(OTP_CODE);
  return match?.[1];
}

export function extractParcelCode(text: string): string | undefined {
  if (!PARCEL_CONTEXT.test(text)) return undefined;
  return text.match(PARCEL_CODE)?.[1];
}

export function extractBillAmount(text: string): string | undefined {
  if (!BILL_CONTEXT.test(text)) return undefined;
  const match = text.match(BILL_AMOUNT);
  return match?.[1]?.replace(/,/g, '');
}

export function extractFlight(text: string): string | undefined {
  const match = text.match(FLIGHT_RE);
  return match ? `${match[1].toUpperCase()}${match[2]}` : undefined;
}

export function isPromotional(text: string): boolean {
  return PROMO_RE.test(text);
}

/**
 * Classifies one notification or shared line.
 *
 * Category priority is deliberate: a bank message that contains "优惠" is still
 * a bill, and a login code that mentions "活动" is still an OTP. Promotion is
 * only the fallback for content with no transactional signal.
 */
export function extractL0(input: {
  text?: string | null;
  title?: string | null;
  app?: string | null;
}): L0Extraction {
  const title = (input.title ?? '').trim();
  const body = (input.text ?? '').trim();
  const text = [title, body].filter(Boolean).join('\n');
  const fallbackTitle = title || firstLine(body);

  if (!text) {
    return { category: 'other', importance: 'low', promotional: false };
  }

  const code = extractVerificationCode(text);
  if (code) {
    return {
      category: 'otp',
      importance: 'high',
      promotional: false,
      title: fallbackTitle,
      code,
    };
  }

  const parcelCode = extractParcelCode(text);
  if (parcelCode || PARCEL_CONTEXT.test(text)) {
    return {
      category: 'parcel',
      importance: 'normal',
      promotional: false,
      title: fallbackTitle,
      code: parcelCode,
    };
  }

  const amount = extractBillAmount(text);
  if (amount || BILL_CONTEXT.test(text)) {
    const currency = /[$]/.test(text) ? 'USD' : /(¥|￥|元)/.test(text) ? 'CNY' : undefined;
    return {
      category: 'bill',
      importance: 'normal',
      promotional: false,
      title: fallbackTitle,
      amount,
      currency,
      merchant: text.match(BILL_MERCHANT)?.[1],
    };
  }

  const flight = extractFlight(text);
  if (flight) {
    return {
      category: 'flight',
      importance: 'normal',
      promotional: false,
      title: fallbackTitle,
      flight,
    };
  }

  const promotional = isPromotional(text);
  if (promotional) {
    return {
      category: 'promo',
      importance: 'low',
      promotional: true,
      title: fallbackTitle,
    };
  }

  if (input.app && CHAT_APPS.has(input.app)) {
    return {
      category: 'chat',
      importance: 'low',
      promotional: false,
      title: fallbackTitle,
    };
  }

  return {
    category: 'other',
    importance: 'low',
    promotional: false,
    title: fallbackTitle,
  };
}
