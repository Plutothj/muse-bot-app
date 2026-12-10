import type { ImportantDate, MemoryFact } from '../api/memory';

export const MEMORY_CATEGORIES = {
  identity: '身份与常住地',
  important_date: '生日与纪念日',
  relationship: '重要关系',
  preference: '生活偏好',
  habit: '作息习惯',
  project: '当前项目',
  other: '其他记忆',
} as const;

const FIELD_LABELS: Record<string, string> = {
  display_name: '称呼', name: '称呼', nickname: '昵称', gender: '性别', age: '年龄', age_range: '年龄段',
  height_cm: '身高', weight_kg: '体重', home_city: '常住城市', city: '常住城市', work_location: '常去地点',
  office_location: '公司地点', home_address: '家庭住址', occupation: '职业', job: '职业', company: '所在公司',
  wake_time: '起床时间', sleep_time: '就寝时间', schedule: '作息习惯', commute_mode: '通勤方式',
  exercise_habit: '运动习惯', diet_preference: '饮食偏好', diet: '饮食偏好', food_allergy: '饮食忌口', coffee_pref: '咖啡偏好',
  coffee_flavor: '咖啡口味', drink_pref: '饮品偏好', airline_pref: '常乘航司', hotel_pref: '酒店偏好', travel_pref: '出行偏好', commute: '通勤方式',
  communication_style: '沟通偏好', language_pref: '语言偏好', reminder_pref: '提醒偏好', tone_pref: '语气偏好',
  family_relationships: '家庭关系', important_contacts: '重要联系人', pets: '宠物', sleep_rhythm: '睡眠节律',
  work_schedule: '工作节奏', meal_rhythm: '用餐节律', planning_style: '计划方式', health_constraints: '自述健康注意事项',
  food_allergies: '食物过敏与禁忌', exercise_preference: '运动偏好', career_goals: '职业方向', learning_goals: '学习目标',
  long_term_goals: '长期愿望', interests: '兴趣爱好', leisure_preference: '休闲偏好', response_detail: '回答详略',
  language_preference: '常用语言', contact_preference: '联系方式偏好', reminder_preference: '提醒偏好', personal_boundaries: '个人边界',
  hobby: '兴趣爱好', hobbies: '兴趣爱好', pet: '宠物', family: '家人情况', partner: '伴侣',
  current_project: '当前项目', goal: '长期目标',
};

export type MemoryNode = {
  id: string;
  category: string;
  title: string;
  body: string;
  person?: string;
  editable: boolean;
  fact?: MemoryFact;
  conflictingFact?: MemoryFact;
  conflictingProfile?: { label: string; content: string };
  profile?: { key: string; label: string; content: string; editable: boolean; confidence?: number; sourceRef?: string | null; updatedAt?: string };
};

export type MemoryLink = { from: number; to: number; reason: 'category' | 'person' };
export type SpherePoint = { x: number; y: number; z: number };

export function memoryCategoryLabel(category: string): string {
  return MEMORY_CATEGORIES[category as keyof typeof MEMORY_CATEGORIES] ?? MEMORY_CATEGORIES.other;
}

export function memoryFactLabel(fact: MemoryFact): string {
  if (fact.importantDate?.title) return fact.importantDate.title;
  if (fact.label?.trim()) return fact.label.trim();
  if (FIELD_LABELS[fact.factKey]) return FIELD_LABELS[fact.factKey];
  if (fact.factKey.startsWith('place:')) return '常去地点';
  if (/[\u4e00-\u9fff]/.test(fact.factKey)) return fact.factKey;
  return memoryCategoryLabel(fact.category);
}

export function readMemoryDate(fact: MemoryFact): ImportantDate | null {
  if (fact.importantDate) return fact.importantDate;
  if (fact.category !== 'important_date') return null;
  try {
    const value = JSON.parse(fact.content);
    if (!value || typeof value !== 'object') return null;
    if (['title', 'person', 'date', 'calendar', 'repeat', 'timeZone'].some((key) => typeof value[key] !== 'string')) return null;
    if (!['gregorian', 'lunar', 'unknown'].includes(value.calendar) || !['yearly', 'once'].includes(value.repeat) || typeof value.remind !== 'boolean') return null;
    return value as ImportantDate;
  } catch {
    return null;
  }
}

export function describeMemoryDate(value: ImportantDate): string {
  const calendar = { gregorian: '公历', lunar: '农历', unknown: '历法待确认' }[value.calendar];
  return [value.person, value.date, calendar, value.repeat === 'yearly' ? '每年' : '单次'].filter(Boolean).join(' · ');
}

export function importantDateGroup(value: ImportantDate | null): string {
  if (!value) return '待确认日期';
  if (/生日|birthday/i.test(value.title)) {
    if (/^(我|自己|本人|me|self)$/i.test(value.person.trim())) return '我的生日';
    return value.person.trim() ? '亲友生日' : '生日 · 人物待确认';
  }
  if (/纪念|周年|annivers/i.test(value.title)) return '纪念日';
  return '其他重要日期';
}

export function importantDateError(value: ImportantDate): string | null {
  if (!value.title.trim() || value.title.length > 100) return '请填写 100 字以内的日期名称';
  if (value.person.length > 80) return '人物名称不能超过 80 字';
  if (!value.date.trim() || value.date.length > 60) return '请填写日期；不确定时可保留原话并选择待确认';
  try {
    new Intl.DateTimeFormat('en', { timeZone: value.timeZone }).format(new Date(0));
  } catch {
    return '请填写有效时区，例如 Asia/Shanghai';
  }
  if (value.calendar !== 'gregorian') return null;
  const match = /^(?:(\d{4})-)?(\d{2})-(\d{2})$/.exec(value.date);
  if (!match || (value.repeat === 'once' && !match[1])) return '公历日期使用 YYYY-MM-DD；每年重复也可填写 MM-DD';
  const year = Number(match[1] ?? 2000);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (year < 1 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return '这个公历日期不存在，请核对月份和日期';
  return null;
}

export function newImportantDate(): ImportantDate {
  return { title: '', person: '', date: '', calendar: 'gregorian', repeat: 'yearly', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai', remind: false };
}

export function buildMemoryNodes(
  facts: MemoryFact[],
  profiles: Array<{ id: string; key: string; label: string; content: string; editable: boolean; group?: string; category?: string; confidence?: number; sourceRef?: string | null; updatedAt?: string }>,
): MemoryNode[] {
  const sameContent = (fact: MemoryFact, content: string) => (fact.displayContent || fact.content).trim().replace(/\r\n/g, '\n') === content.trim().replace(/\r\n/g, '\n');
  const activeFacts = facts.filter((fact) => fact.status !== 'deleted' && fact.status !== 'superseded' && fact.content.trim());
  const ambiguousKeys = new Set(profiles.filter((field) => !field.editable).map((field) => field.key));
  const profileCategories: Record<string, string> = { relationships: 'relationship', routine: 'habit', wellbeing: 'habit', work: 'project', interests: 'preference', communication: 'preference' };
  // Prefer the real fact ID for identical content. Keep conflicting values as
  // separate nodes instead of losing either source behind a shared profile key.
  const nodes: MemoryNode[] = profiles.filter((field) => !field.editable || !activeFacts.some((fact) => fact.factKey === field.key && fact.category !== 'important_date' && sameContent(fact, field.content))).map((field) => ({
    id: `profile:${field.id}`, category: field.category ?? profileCategories[field.group ?? 'identity'] ?? 'identity', title: field.label, body: field.content,
    editable: field.editable, profile: field,
    conflictingFact: activeFacts.find((fact) => fact.factKey === field.key && !sameContent(fact, field.content)),
  }));
  const ids = new Set<string>();
  for (const fact of activeFacts) {
    if (ids.has(fact.id)) continue;
    ids.add(fact.id);
    const date = readMemoryDate(fact);
    const profile = profiles.find((field) => field.key === fact.factKey && sameContent(fact, field.content));
    nodes.push({
      id: `fact:${fact.id}`, category: fact.category, title: date?.title || profile?.label || memoryFactLabel(fact),
      body: fact.displayContent || (date ? describeMemoryDate(date) : fact.content),
      person: date?.person.trim() || undefined,
      editable: !ambiguousKeys.has(fact.factKey), fact,
      conflictingProfile: profiles.find((field) => field.key === fact.factKey && !sameContent(fact, field.content)),
    });
  }
  return nodes;
}

export function filterMemoryNodes(nodes: MemoryNode[], query: string, category = 'all'): MemoryNode[] {
  const term = query.trim().toLocaleLowerCase();
  return nodes.filter((node) => (category === 'all' || node.category === category) &&
    (!term || [node.title, node.body, node.person, memoryCategoryLabel(node.category)].filter(Boolean).join(' ').toLocaleLowerCase().includes(term)));
}

export function buildMemorySphere(nodes: MemoryNode[], offset = 0, limit = 80) {
  const window = nodes.slice(offset, offset + limit);
  const points = window.map((_, index): SpherePoint => {
    const y = window.length === 1 ? 0 : 1 - (index / (window.length - 1)) * 2;
    const radius = Math.sqrt(1 - y * y);
    const theta = index * Math.PI * (3 - Math.sqrt(5));
    return { x: Math.cos(theta) * radius, y, z: Math.sin(theta) * radius };
  });
  const links: MemoryLink[] = [];
  const byCategory = new Map<string, number>();
  const byPerson = new Map<string, number>();
  window.forEach((node, index) => {
    const categoryPrev = byCategory.get(node.category);
    if (categoryPrev !== undefined) links.push({ from: categoryPrev, to: index, reason: 'category' });
    byCategory.set(node.category, index);
    const person = node.person?.trim().toLocaleLowerCase();
    if (person) {
      const personPrev = byPerson.get(person);
      if (personPrev !== undefined && personPrev !== categoryPrev) links.push({ from: personPrev, to: index, reason: 'person' });
      byPerson.set(person, index);
    }
  });
  return { nodes: window, points, links };
}
