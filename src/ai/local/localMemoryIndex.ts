import { redactPII } from './piiRedaction';
import { checkSlmGate, runLocalEmbedding, runLocalSlmCompletion } from './slmRuntime';
import { enqueueSlmTask } from './slmTaskQueue';

/**
 * On-device semantic memory index powered by BGE-Small-ZH + MMKV persistence
 * (Sections 5.1 & 5.2 of v2 spec).
 *
 * Raw personal notes, ideas, and chat conclusions stay strictly on-device.
 * Only top-K redacted snippets are selectively attached to cloud prompts.
 */

export type LocalMemoryKind = 'idea' | 'chat_highlight' | 'notice_rollup' | 'goal';

export type LocalMemoryRecord = {
  id: string;
  kind: LocalMemoryKind;
  title: string;
  content: string;
  tags?: string[];
  createdAt: number;
  vector?: number[];
};

export type RecalledMemory = {
  record: Omit<LocalMemoryRecord, 'vector'>;
  score: number;
};

export type IdeaWeaveResult = {
  matchedIdea?: RecalledMemory;
  matchedGoal?: RecalledMemory;
  nextAction: string;
  mergeSuggestion?: string;
  engine: 'l0' | 'slm';
};

const STORAGE_KEY = 'muse-local-memory-index-v1';
const MAX_RECORDS = 300;

let records: LocalMemoryRecord[] = [];
let hydrated = false;

function getKv(): { getString: (k: string) => string | undefined; set: (k: string, v: string) => void } | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { createMMKV } = require('react-native-mmkv') as typeof import('react-native-mmkv');
    return createMMKV({ id: 'muse-local-memory' });
  } catch {
    return null;
  }
}

function hydrateOnce() {
  if (hydrated) return;
  hydrated = true;
  const kv = getKv();
  if (!kv) return;
  try {
    const raw = kv.getString(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as LocalMemoryRecord[];
    if (Array.isArray(parsed)) {
      records = parsed.slice(0, MAX_RECORDS);
    }
  } catch {
    records = [];
  }
}

function persist() {
  const kv = getKv();
  if (!kv) return;
  try {
    kv.set(STORAGE_KEY, JSON.stringify(records.slice(0, MAX_RECORDS)));
  } catch {
    // Ignore quota errors gracefully.
  }
}

function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

function keywordFallbackScore(query: string, record: LocalMemoryRecord): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const hay = `${record.title} ${record.content} ${(record.tags ?? []).join(' ')}`.toLowerCase();
  if (hay.includes(q)) return 0.72;
  const tokens = q.split(/[\s，,。；;、]+/).filter((t) => t.length >= 2);
  if (tokens.length === 0) return 0;
  const hits = tokens.filter((t) => hay.includes(t)).length;
  return (hits / tokens.length) * 0.65;
}

/** Inserts or updates a local memory record and embeds it via BGE-Small-ZH when available. */
export async function upsertLocalMemory(
  item: Omit<LocalMemoryRecord, 'vector' | 'createdAt'> & { createdAt?: number },
): Promise<void> {
  hydrateOnce();
  let vector: number[] | undefined;
  try {
    const vec = await runLocalEmbedding(`${item.title} ${item.content}`.slice(0, 320));
    vector = Array.from(vec);
  } catch {
    // Embedding model not downloaded yet; record still works via keyword fallback.
  }

  const next: LocalMemoryRecord = {
    ...item,
    createdAt: item.createdAt ?? Date.now(),
    vector,
  };
  records = [next, ...records.filter((r) => r.id !== item.id)].slice(0, MAX_RECORDS);
  persist();
}

/**
 * Recalls top-K semantically related local memories in ~50ms using BGE-Small-ZH.
 */
export async function recallLocalMemories(
  query: string,
  options: { topK?: number; minScore?: number; kinds?: LocalMemoryKind[] } = {},
): Promise<RecalledMemory[]> {
  hydrateOnce();
  const trimmed = query.trim();
  if (trimmed.length < 2 || records.length === 0) return [];

  const topK = options.topK ?? 3;
  const minScore = options.minScore ?? 0.56;
  const pool = options.kinds
    ? records.filter((r) => options.kinds!.includes(r.kind))
    : records;
  if (pool.length === 0) return [];

  let queryVec: Float32Array | null = null;
  try {
    queryVec = await runLocalEmbedding(trimmed.slice(0, 240));
  } catch {
    queryVec = null;
  }

  const scored: RecalledMemory[] = [];
  for (const r of pool) {
    const score =
      queryVec && r.vector && r.vector.length === queryVec.length
        ? cosineSimilarity(queryVec, r.vector)
        : keywordFallbackScore(trimmed, r);
    if (score >= minScore) {
      const { vector: _drop, ...cleanRecord } = r;
      scored.push({ record: cleanRecord, score });
    }
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, topK);
}

/** Formats recalled local memories into a compact, PII-redacted snippet for cloud context. */
export function formatRedactedMemoryContext(recalled: RecalledMemory[]): string {
  if (recalled.length === 0) return '';
  return recalled
    .map((m, i) => `${i + 1}. [${m.record.kind}] ${redactPII(m.record.title)}：${redactPII(m.record.content).slice(0, 90)}`)
    .join('\n');
}

/**
 * Automatically checks a newly captured idea against existing ideas & goals,
 * detects near-duplicates, and extracts one concrete Next Action (Section 5.2).
 */
export async function weaveNewIdea(ideaText: string): Promise<IdeaWeaveResult> {
  const [relatedIdeas, relatedGoals] = await Promise.all([
    recallLocalMemories(ideaText, { topK: 1, minScore: 0.68, kinds: ['idea'] }),
    recallLocalMemories(ideaText, { topK: 1, minScore: 0.6, kinds: ['goal'] }),
  ]);

  const matchedIdea = relatedIdeas[0];
  const matchedGoal = relatedGoals[0];
  const mergeSuggestion = matchedIdea
    ? `与之前的灵感「${matchedIdea.record.title}」高度相似，建议合并整理`
    : matchedGoal
      ? `可归入目标「${matchedGoal.record.title}」`
      : undefined;

  const gate = await checkSlmGate();
  if (!gate.ok) {
    return {
      matchedIdea,
      matchedGoal,
      nextAction: `花 5 分钟把「${ideaText.slice(0, 14)}」拆出第一步`,
      mergeSuggestion,
      engine: 'l0',
    };
  }

  try {
    return await enqueueSlmTask({
      priority: 'P2',
      label: '灵感织网与行动拆解',
      run: async () => {
        const res = await runLocalSlmCompletion({
          systemPrompt:
            '把用户的随手灵感拆解成1条不超过18字的最小可执行下一步（Next Action），动词开头。只输出纯文本。',
          userPrompt: ideaText.slice(0, 240),
          maxTokens: 48,
          timeoutMs: 3_500,
          expectJson: false,
          taskLabel: '灵感下一步拆解',
        });
        return {
          matchedIdea,
          matchedGoal,
          nextAction: res.text.trim().slice(0, 28) || `先列出「${ideaText.slice(0, 12)}」的关键步骤`,
          mergeSuggestion,
          engine: 'slm',
        };
      },
    });
  } catch {
    return {
      matchedIdea,
      matchedGoal,
      nextAction: `花 5 分钟把「${ideaText.slice(0, 14)}」拆出第一步`,
      mergeSuggestion,
      engine: 'l0',
    };
  }
}