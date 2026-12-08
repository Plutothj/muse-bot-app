/**
 * Classifies content that arrives through the system share sheet.
 *
 * The point is to turn "here is a photo and some text" into a semantic event the
 * proactive engine understands (`input.screenshot_shared` with a kind), instead
 * of dumping raw blobs into chat. Classification is local pattern matching on
 * the shared text and filename — no upload, no model call, instant.
 */

export type SharedContentKind =
  | 'restaurant'
  | 'receipt'
  | 'product'
  | 'ticket'
  | 'flight'
  | 'address'
  | 'document'
  | 'image'
  | 'link'
  | 'text';

export type SharedAnalysis = {
  kind: SharedContentKind;
  /** Short label for the chat bubble chip. */
  label: string;
  /** Entities pulled out locally, e.g. flight number or amount. */
  entities: Record<string, string>;
  /** Best-effort instruction the composer can prefill. */
  suggestedPrompt: string;
};

const PATTERNS: Array<{
  kind: SharedContentKind;
  label: string;
  test: (input: { text: string; fileName: string; mime: string }) => boolean;
  extract?: (text: string) => Record<string, string>;
  prompt: (entities: Record<string, string>) => string;
}> = [
  {
    kind: 'flight',
    label: '航班信息',
    test: ({ text }) => /\b(CA|MU|CZ|HU|ZH|MF|3U|9C|HO)\d{3,4}\b/i.test(text),
    extract: (text) => {
      const match = text.match(/\b((?:CA|MU|CZ|HU|ZH|MF|3U|9C|HO)\d{3,4})\b/i);
      return match ? { flight: match[1].toUpperCase() } : ({} as Record<string, string>);
    },
    prompt: (entities) => `帮我盯一下航班 ${entities.flight ?? ''} 的动态，有变化就提醒我`,
  },
  {
    kind: 'restaurant',
    label: '餐厅信息',
    test: ({ text }) => /(餐厅|restaurant|预订|订位|人均|¥\s?\d+\/人)/i.test(text),
    prompt: () => '帮我看看这家餐厅，如果能预订就帮我订位',
  },
  {
    kind: 'receipt',
    label: '收据/账单',
    test: ({ text }) => /(合计|总计|收款|发票|小票|¥\s?\d+\.\d{2}|实付)/.test(text),
    extract: (text) => {
      const match = text.match(/(?:合计|总计|实付)[^\d]{0,6}(\d+(?:\.\d{2})?)/);
      return match ? { amount: match[1] } : ({} as Record<string, string>);
    },
    prompt: (entities) => `帮我把这张收据记到账本里${entities.amount ? `，金额 ${entities.amount}` : ''}`,
  },
  {
    kind: 'ticket',
    label: '票务信息',
    test: ({ text }) => /(取件码|快递|运单|订单号|票号|座位|检票)/.test(text),
    prompt: () => '帮我整理这条票务/快递信息，需要的话加到待办里',
  },
  {
    kind: 'product',
    label: '商品链接',
    test: ({ text }) => /(淘宝|京东|天猫|拼多多|amazon|item\.taobao|jd\.com)/i.test(text),
    prompt: () => '帮我看看这个商品，比一下价再决定',
  },
  {
    kind: 'address',
    label: '地址',
    test: ({ text }) => /(地址|导航|途经|位于).{0,40}(路|街|号|大厦|广场)/.test(text),
    prompt: () => '把这个地址收好，我要去的时候直接导航',
  },
  {
    kind: 'link',
    label: '网页链接',
    test: ({ text }) => /^https?:\/\//i.test(text.trim()),
    prompt: () => '帮我读一下这个链接，提炼要点',
  },
  {
    kind: 'image',
    label: '图片',
    test: ({ mime }) => mime.startsWith('image/'),
    prompt: () => '看看这张图里有什么值得处理的',
  },
  {
    kind: 'document',
    label: '文件',
    test: ({ mime, fileName }) =>
      /pdf|word|excel|sheet|presentation/.test(mime) || /\.(pdf|docx?|xlsx?|pptx?)$/i.test(fileName),
    prompt: () => '帮我概括这份文件，并指出需要我注意的地方',
  },
];

export function analyzeShared(input: {
  text?: string | null;
  fileName?: string;
  mimeType?: string;
  type?: string | null;
}): SharedAnalysis {
  const text = (input.text ?? '').trim();
  const fileName = input.fileName ?? '';
  const mime = input.mimeType ?? '';
  const haystack = { text, fileName, mime };

  for (const pattern of PATTERNS) {
    if (!pattern.test(haystack)) continue;
    const entities = pattern.extract?.(text) ?? {};
    return {
      kind: pattern.kind,
      label: pattern.label,
      entities,
      suggestedPrompt: pattern.prompt(entities),
    };
  }

  // Fall back on the intent type before defaulting to plain text.
  if (input.type === 'weburl') {
    return { kind: 'link', label: '网页链接', entities: {}, suggestedPrompt: '帮我读一下这个链接' };
  }
  if (input.type === 'media' || mime.startsWith('image/')) {
    return { kind: 'image', label: '图片', entities: {}, suggestedPrompt: '看看这张图' };
  }
  if (input.type === 'file') {
    return { kind: 'document', label: '文件', entities: {}, suggestedPrompt: '帮我概括这份文件' };
  }

  return { kind: 'text', label: '文本', entities: {}, suggestedPrompt: '帮我处理这段内容' };
}
