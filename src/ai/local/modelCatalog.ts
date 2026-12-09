/**
 * Curated on-device GGUF model catalog for Muse Android.
 *
 * Models are NEVER bundled into the APK; they are downloaded on demand over
 * Wi-Fi to `Paths.document/muse-models/` and verified with native streaming
 * SHA-256. China-friendly mirrors (ModelScope & HF-Mirror) are prioritized so
 * mainland Android users can download reliably without a proxy.
 */

export type LocalModelRole = 'slm' | 'embedding';
export type ModelMirrorKey = 'modelscope' | 'hf_mirror' | 'huggingface';

export type LocalModelSpec = {
  id: string;
  name: string;
  shortName: string;
  role: LocalModelRole;
  fileName: string;
  /** Human-readable size label, e.g. "~485 MB". */
  sizeLabel: string;
  /** Approximate expected size in MB (used for pre-download free-space check). */
  approxSizeMb: number;
  /** Minimum bytes required to treat a completed download as intact (guards against HTML error pages). */
  minValidBytes: number;
  /** Minimum device RAM (MB) recommended to run safely. */
  minRamMb: number;
  /** Peak runtime RAM (MB) estimate shown in UI. */
  peakRamMb: number;
  /** Whether recommended by default for most devices. */
  recommended?: boolean;
  /** Whether flagged as flagship-only (e.g. RAM >= 12GB). */
  flagshipOnly?: boolean;
  summary: string;
  unlocks: string[];
  urls: Record<ModelMirrorKey, string>;
};

export const MODEL_MIRRORS: Array<{ key: ModelMirrorKey; label: string; hint: string }> = [
  { key: 'modelscope', label: 'ModelScope 魔搭（国内高速）', hint: '国内网络直连首选' },
  { key: 'hf_mirror', label: 'HF-Mirror 国内镜像', hint: '备选国内镜像源' },
  { key: 'huggingface', label: 'Hugging Face 官方源', hint: '海外网络直连' },
];

export const LOCAL_MODEL_CATALOG: LocalModelSpec[] = [
  {
    id: 'qwen3-0.6b-q4',
    name: 'Qwen3 0.6B（极速预处理 · Q4_K_M）',
    shortName: 'Qwen3 0.6B',
    role: 'slm',
    fileName: 'Qwen3-0.6B-Q4_K_M.gguf',
    sizeLabel: '~485 MB',
    approxSizeMb: 485,
    minValidBytes: 250 * 1024 * 1024,
    minRamMb: 4096,
    peakRamMb: 750,
    recommended: true,
    summary: '默认推荐。关闭思考模式直出 JSON，0.4–1.5 秒完成非标准通知提取、灵感归类、对话命名与快捷回复草稿。',
    unlocks: [
      '非标准快递/会议变更/账单通知本地结构化',
      '灵感与语音速记自动拆解标题、分类与截止时间',
      '对话 2 轮后零云端 Token 自动起名',
      '快捷口语回复草稿与无网急救问答',
    ],
    urls: {
      modelscope:
        'https://modelscope.cn/models/unsloth/Qwen3-0.6B-GGUF/resolve/master/Qwen3-0.6B-Q4_K_M.gguf',
      hf_mirror:
        'https://hf-mirror.com/unsloth/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q4_K_M.gguf',
      huggingface:
        'https://huggingface.co/unsloth/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q4_K_M.gguf',
    },
  },
  {
    id: 'qwen3-1.7b-q4',
    name: 'Qwen3 1.7B（进阶中文 · Q4_K_M）',
    shortName: 'Qwen3 1.7B',
    role: 'slm',
    fileName: 'Qwen3-1.7B-Q4_K_M.gguf',
    sizeLabel: '~1.1 GB',
    approxSizeMb: 1120,
    minValidBytes: 750 * 1024 * 1024,
    minRamMb: 10240,
    peakRamMb: 1800,
    flagshipOnly: true,
    summary: '适合 12GB+ 内存旗舰机。中文语境理解、复杂通知抽取、本地隐私摘要与离线回复质量显著更强。',
    unlocks: [
      '复杂中文多段通知与截屏 OCR 深度结构化',
      '更精准的本地 PII 人名/地址补充脱敏',
      '高质量纯本地私密日记回顾与离线助手',
    ],
    urls: {
      modelscope:
        'https://modelscope.cn/models/unsloth/Qwen3-1.7B-GGUF/resolve/master/Qwen3-1.7B-Q4_K_M.gguf',
      hf_mirror:
        'https://hf-mirror.com/unsloth/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf',
      huggingface:
        'https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf',
    },
  },
  {
    id: 'bge-small-zh-q8',
    name: 'BGE-Small 中文语义向量（Q8_0）',
    shortName: 'BGE-Small-ZH',
    role: 'embedding',
    fileName: 'bge-small-zh-v1.5-q8_0.gguf',
    sizeLabel: '~36 MB',
    approxSizeMb: 36,
    minValidBytes: 15 * 1024 * 1024,
    minRamMb: 3072,
    peakRamMb: 150,
    recommended: true,
    summary: '极轻省电的中文语义向量模型，为本地聊天、灵感与通知记录建立离线语义召回索引。',
    unlocks: [
      '离线语义搜索历史消息、灵感与本地通知',
      '发往云端前在手机本地先精准召回最相关上下文',
    ],
    urls: {
      modelscope:
        'https://modelscope.cn/models/CompendiumLabs/bge-small-zh-v1.5-gguf/resolve/master/bge-small-zh-v1.5-q8_0.gguf',
      hf_mirror:
        'https://hf-mirror.com/CompendiumLabs/bge-small-zh-v1.5-gguf/resolve/main/bge-small-zh-v1.5-q8_0.gguf',
      huggingface:
        'https://huggingface.co/CompendiumLabs/bge-small-zh-v1.5-gguf/resolve/main/bge-small-zh-v1.5-q8_0.gguf',
    },
  },
];

export function getModelSpec(id: string): LocalModelSpec | undefined {
  return LOCAL_MODEL_CATALOG.find((m) => m.id === id);
}
