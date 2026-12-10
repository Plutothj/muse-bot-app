import { createMMKV } from 'react-native-mmkv';

const mmkv = createMMKV();

export type ToneProfile = 'concise' | 'warm' | 'humorous' | 'minimal';

export type OrbPreset = {
  id: string;
  label: string;
  /** A single hue. Depth comes from shading, never from blending hues. */
  color: string;
};

export const ORB_PRESETS: OrbPreset[] = [
  { id: 'brand', label: '品牌蓝', color: '#0A6BFF' },
  { id: 'ink', label: '炭黑', color: '#111318' },
  { id: 'mint', label: '薄荷青', color: '#10B981' },
  { id: 'amber', label: '暖琥珀', color: '#F59E0B' },
  { id: 'violet', label: '靛紫', color: '#6D4AFF' },
  { id: 'slate', label: '雾灰', color: '#7A8294' },
];

export const NAME_SUGGESTIONS = ['Muse', 'Jarvis', 'Nova', 'Echo'];

/** Resolves the persisted orb preset to its single brand hue. */
export function orbColorFor(orbId: string): string {
  return ORB_PRESETS.find((preset) => preset.id === orbId)?.color ?? ORB_PRESETS[0].color;
}

export const TONE_OPTIONS: Array<{ id: ToneProfile; label: string; preview: string }> = [
  {
    id: 'concise',
    label: '干练高效',
    preview: '收到，已帮你核对明早日程与天气，出门前 10 分钟提醒你。',
  },
  {
    id: 'warm',
    label: '温暖贴心',
    preview: '明早有点凉，我把外套和伞都记在提醒里了，路上慢一点呀。',
  },
  {
    id: 'humorous',
    label: '幽默风趣',
    preview: '放心，快递到了我喊你，绝不让你白跑一趟 😎',
  },
  {
    id: 'minimal',
    label: '极简话少',
    preview: '日程已核对。明早 8:00 提醒。',
  },
];

type OnboardingState = {
  /** What Muse calls the user. Empty until onboarding asks. */
  userName: string;
  name: string;
  tone: ToneProfile;
  orbId: string;
  permissions: Record<string, boolean>;
  hasCompletedOnboarding: boolean;
  firstTask?: string;
};

const DEFAULTS: OnboardingState = {
  userName: '',
  name: 'Muse',
  tone: 'concise',
  orbId: 'aurora',
  permissions: {
    location: false,
    notifications: false,
    motion: false,
    accessibility: false,
  },
  hasCompletedOnboarding: false,
};

export function loadOnboarding(): OnboardingState {
  const raw = mmkv.getString('muse-onboarding');
  if (!raw) return DEFAULTS;
  try {
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<OnboardingState>) };
  } catch {
    return DEFAULTS;
  }
}

export function saveOnboarding(patch: Partial<OnboardingState>): OnboardingState {
  const next = { ...loadOnboarding(), ...patch };
  mmkv.set('muse-onboarding', JSON.stringify(next));
  mmkv.set('muse-onboarded', next.hasCompletedOnboarding);
  return next;
}

export function generateSoulMarkdown(state: OnboardingState): string {
  const tone = TONE_OPTIONS.find((option) => option.id === state.tone);
  const orb = ORB_PRESETS.find((preset) => preset.id === state.orbId);
  return `# SOUL.md

## 身份
- 名称：${state.name}
- 对用户的称呼：${state.userName || '用户'}
- 形象：${orb?.label ?? '品牌蓝'} 光球

## 语气
- 风格：${tone?.label ?? '干练高效'}
- 示例：${tone?.preview ?? ''}

## 边界
- 对外发送邮件、消息前必须经用户批准
- 删除或修改他人共享的日程/文件前必须经用户批准
- 不执行任何资金相关操作
`;
}

export function generateProactivePreferences(state: OnboardingState): string {
  return `# PROACTIVE_PREFERENCES.md

## 感知开关
${Object.entries(state.permissions)
  .map(([key, value]) => `- ${key}: ${value ? '已开启' : '未开启'}`)
  .join('\n')}

## 主动消息
- 等级：balanced
- 免打扰：22:30 - 07:30
- 会议中/驾车中仅静默写入 Feed
`;
}
