import type { MemoryNode } from './memoryGraphModel';

export const MEMORY_CLOUD_PAGE_SIZE = 32;

export type MemoryWord = {
  node: MemoryNode;
  label: string;
  point: readonly [number, number, number];
};

// Field/category headings describe the slot; its value is the useful cloud word.
const FIELD_TITLES = new Set([
  '记忆', '事实', '画像', '个人画像', '身份', '偏好', '习惯', '关系', '项目', '其他',
  '身份与常住地', '生日与纪念日', '重要关系', '生活偏好', '作息习惯', '当前项目', '其他记忆',
  '称呼', '昵称', '性别', '年龄', '年龄段', '身高', '体重', '常住城市', '常去地点', '公司地点', '家庭住址',
  '职业', '所在公司', '起床时间', '就寝时间', '通勤方式', '运动习惯', '饮食偏好', '饮食忌口', '咖啡偏好',
  '咖啡口味', '饮品偏好', '常乘航司', '酒店偏好', '出行偏好', '沟通偏好', '语言偏好', '提醒偏好', '语气偏好',
  '家庭关系', '重要联系人', '宠物', '睡眠节律', '工作节奏', '用餐节律', '计划方式', '自述健康注意事项',
  '食物过敏与禁忌', '运动偏好', '职业方向', '学习目标', '长期愿望', '兴趣爱好', '休闲偏好', '回答详略',
  '常用语言', '联系方式偏好', '个人边界', '家人情况', '伴侣', '长期目标',
]);

function plainText(source: string): string {
  const text = source.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  // Do not mine arbitrary serialized fields, coordinates or internal metadata for labels.
  if (/^(?:\{|\[)/u.test(text)) return '';
  return text
    .replace(/^\s*(?:[-*+•]\s+|\d+\.\s+)/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

function firstPhrase(source: string, title: string): string {
  const line = plainText(source).split(/\r?\n/).find((part) => part.trim())?.trim() ?? '';
  const colon = line.search(/[:：]/u);
  const content = colon >= 0 && line.slice(0, colon).trim() === title ? line.slice(colon + 1) : line;
  return content.split(/[。！？!?；;，,、|｜·•]|\.(?:\s|$)/u).find((part) => part.trim())?.trim() ?? '';
}

function shortenLabel(text: string): string {
  if (Array.from(text).length <= 10) return text;

  // Hermes need not provide Intl.Segmenter. Keep emoji sequences and combining marks whole.
  const clusters: string[] = [];
  for (const character of text) {
    const previous = clusters[clusters.length - 1];
    const extendsCluster = /[\p{Mark}\u200d\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}]/u.test(character);
    const flagPair = previous && /^\p{Regional_Indicator}$/u.test(previous) && /^\p{Regional_Indicator}$/u.test(character);
    if (previous && (extendsCluster || previous.endsWith('\u200d') || flagPair)) {
      clusters[clusters.length - 1] += character;
    } else {
      clusters.push(character);
    }
  }

  let codePoints = 0;
  const kept: string[] = [];
  for (const cluster of clusters) {
    const size = Array.from(cluster).length;
    // One extended emoji may itself exceed the approximate ten-code-point budget.
    if (codePoints + size > 9 && kept.length) break;
    kept.push(cluster);
    codePoints += size;
    if (codePoints >= 9) break;
  }
  return kept.length === clusters.length ? text : `${kept.join('').trimEnd()}…`;
}

function wordLabel(node: MemoryNode): string {
  const title = plainText(node.title).replace(/\s+/g, ' ');
  const body = firstPhrase(node.body, title);
  if (node.category === 'important_date') {
    const date = node.fact?.importantDate;
    const dateTitle = plainText(date?.title ?? '').replace(/\s+/g, ' ') || title || body;
    const person = plainText(node.person?.trim() || date?.person || '').replace(/\s+/g, ' ');
    const label = person && dateTitle && !dateTitle.toLocaleLowerCase().includes(person.toLocaleLowerCase())
      ? `${person}的${dateTitle}`
      : dateTitle || person;
    return shortenLabel(label);
  }
  return shortenLabel(title && !FIELD_TITLES.has(title) ? title : body || title);
}

export function buildMemoryWords(
  nodes: readonly MemoryNode[],
  offset = 0,
  limit = MEMORY_CLOUD_PAGE_SIZE,
): MemoryWord[] {
  const start = Math.max(0, Math.trunc(offset));
  const page = nodes.slice(start, start + Math.max(0, Math.trunc(limit)));
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  return page.map((node, index): MemoryWord => {
    const y = 1 - 2 * (index + 0.5) / page.length;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const angle = index * goldenAngle;
    return {
      node,
      label: wordLabel(node),
      point: [Math.cos(angle) * radius, y, Math.sin(angle) * radius],
    };
  });
}
