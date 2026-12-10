import { useMuseStore } from '@/src/store/useMuseStore';
import type { LiveContextSnapshot } from '@/src/types/context';

import { formatRedactedMemoryContext, recallLocalMemories } from './localMemoryIndex';
import { checkSlmGate, runLocalSlmCompletion } from './slmRuntime';
import { enqueueSlmTask } from './slmTaskQueue';

// ============================================================================
// 1. Offline Brain & Deferred Cloud Execution Queue (Section 5.4)
// ============================================================================

export type DeferredCloudTask = {
  id: string;
  userPrompt: string;
  intentSummary: string;
  createdAt: number;
};

const QUEUE_STORAGE_KEY = 'muse-offline-task-queue-v1';

function getKv(): { getString: (k: string) => string | undefined; set: (k: string, v: string) => void } | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { createMMKV } = require('react-native-mmkv') as typeof import('react-native-mmkv');
    return createMMKV({ id: 'muse-offline-queue' });
  } catch {
    return null;
  }
}

let queueCache: DeferredCloudTask[] | null = null;

function loadQueue(): DeferredCloudTask[] {
  if (queueCache) return queueCache;
  const kv = getKv();
  try {
    const raw = kv?.getString(QUEUE_STORAGE_KEY);
    queueCache = raw ? (JSON.parse(raw) as DeferredCloudTask[]) : [];
  } catch {
    queueCache = [];
  }
  return queueCache;
}

function saveQueue(items: DeferredCloudTask[]) {
  queueCache = items.slice(0, 50);
  try {
    getKv()?.set(QUEUE_STORAGE_KEY, JSON.stringify(queueCache));
  } catch {
    // Ignore storage error gracefully.
  }
}

export const OfflineTaskQueue = {
  list(): DeferredCloudTask[] {
    return [...loadQueue()];
  },
  enqueue(task: Omit<DeferredCloudTask, 'id' | 'createdAt'>): DeferredCloudTask {
    const created: DeferredCloudTask = {
      ...task,
      id: `offline-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      createdAt: Date.now(),
    };
    saveQueue([created, ...loadQueue()]);
    return created;
  },
  remove(id: string): void {
    saveQueue(loadQueue().filter((t) => t.id !== id));
  },
  /** Call when network transitions back to wifi/cellular to dispatch queued cloud tasks. */
  async flush(executor: (task: DeferredCloudTask) => Promise<void>): Promise<number> {
    const items = [...loadQueue()].reverse();
    let succeeded = 0;
    for (const item of items) {
      try {
        await executor(item);
        this.remove(item.id);
        succeeded += 1;
      } catch {
        // Keep failed task for next retry.
      }
    }
    return succeeded;
  },
};

export type OfflineHandleResult = {
  replyText: string;
  queuedTask?: DeferredCloudTask;
  recalledCount: number;
};

/**
 * Handles a user message while offline / in airplane mode using BGE local memory
 * + Qwen3 1.7B/0.6B, and queues cloud-only tool tasks for automatic submission later.
 */
export async function handleOfflineMessage(userText: string): Promise<OfflineHandleResult> {
  const recalled = await recallLocalMemories(userText, { topK: 3, minScore: 0.52 });
  const memoryBlock = formatRedactedMemoryContext(recalled);

  const needsOnlineTool = /(发邮件|发微信|查机票|订酒店|查天气|搜一下|联网|帮我买|查快递)/.test(userText);
  if (needsOnlineTool) {
    const queuedTask = OfflineTaskQueue.enqueue({
      userPrompt: userText,
      intentSummary: userText.slice(0, 32),
    });
    return {
      replyText: `当前处于离线模式，我已把「${queuedTask.intentSummary}」存入待执行队列，网络恢复后会提醒你一键提交执行。`,
      queuedTask,
      recalledCount: recalled.length,
    };
  }

  const gate = await checkSlmGate();
  if (!gate.ok) {
    return {
      replyText: memoryBlock
        ? `当前离线且端侧模型未就绪，帮你从本机记忆里找到这些相关内容：\n${memoryBlock}`
        : '当前处于离线模式，且本机尚未启用端侧语言模型。联网后可自动继续，或在「端侧隐私 AI 中心」下载 Qwen3 模型开启离线大脑。',
      recalledCount: recalled.length,
    };
  }

  const answer = await enqueueSlmTask({
    priority: 'P0',
    label: '离线大脑问答',
    run: async () => {
      const prompt = memoryBlock
        ? `【本机相关记忆】\n${memoryBlock}\n\n【用户问题】\n${userText.slice(0, 500)}`
        : userText.slice(0, 500);
      const res = await runLocalSlmCompletion({
        systemPrompt:
          '你是 Muse 离线端侧大脑（纯本机运行，不联网）。优先依据本机相关记忆简洁回答用户问题，不超过140字；不知道的明确说需要联网核实。',
        userPrompt: prompt,
        maxTokens: 220,
        timeoutMs: 8_000,
        expectJson: false,
        taskLabel: '离线大脑问答',
      });
      return res.text.trim();
    },
  });

  return {
    replyText: answer || '已完成本地思考，恢复网络后可以为你进一步补充最新信息。',
    recalledCount: recalled.length,
  };
}

// ============================================================================
// 2. Charging-Idle Pure-Local Daily Recap (Section 5.3, 1.7B Preferred)
// ============================================================================

export type DailyRecapInput = {
  snapshot: LiveContextSnapshot;
  completedGoals: string[];
  newIdeas: string[];
  chatTopics: string[];
  noticeHighlights: string[];
};

const RECAP_LAST_DAY_KEY = 'muse-local-daily-recap-day';

/**
 * Runs only when the phone is charging, idle/backgrounded, and battery >= 30%.
 * Synthesizes a private on-device daily recap card directly into the local Feed.
 */
export async function runChargingIdleDailyRecap(
  input: DailyRecapInput,
): Promise<{ generated: boolean; reason?: string }> {
  const { device, health, motion } = input.snapshot;
  const hour = new Date().getHours();
  if (hour < 20) return { generated: false, reason: '未到晚间复盘时段' };
  if (!device.isCharging) return { generated: false, reason: '未连接充电器' };
  if (device.appState === 'active') return { generated: false, reason: '前台活跃期跳过P3复盘' };
  if (typeof device.batteryLevel === 'number' && device.batteryLevel < 30) {
    return { generated: false, reason: '电量低于30%' };
  }

  const todayKey = new Date().toISOString().slice(0, 10);
  const kv = getKv();
  if (kv?.getString(RECAP_LAST_DAY_KEY) === todayKey) {
    return { generated: false, reason: '今日已生成复盘' };
  }

  const gate = await checkSlmGate();
  if (!gate.ok) return { generated: false, reason: gate.reason };

  const facts = [
    `日期：${todayKey}`,
    health?.lastNightSleepHours ? `昨晚睡眠：${health.lastNightSleepHours.toFixed(1)}小时` : '',
    motion?.todaySteps ? `今日步数：${motion.todaySteps}` : '',
    input.completedGoals.length ? `完成目标：${input.completedGoals.slice(0, 5).join('、')}` : '',
    input.newIdeas.length ? `记录灵感：${input.newIdeas.slice(0, 5).join('、')}` : '',
    input.chatTopics.length ? `聊过主题：${input.chatTopics.slice(0, 5).join('、')}` : '',
    input.noticeHighlights.length ? `重要通知：${input.noticeHighlights.slice(0, 4).join('；')}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  if (facts.length < 24) return { generated: false, reason: '今日本地记录不足' };

  try {
    const bullets = await enqueueSlmTask({
      priority: 'P3',
      label: '夜间充电纯本地日复盘',
      tag: 'daily-recap',
      abortPreviousSameTag: true,
      run: async () => {
        const res = await runLocalSlmCompletion({
          systemPrompt:
            '你是运行在用户本机的私密复盘助理。根据今天记录的碎片，生成3条简短温和的中文复盘要点（每条不超过28字，包含：1.今日进展 2.精力/健康观察 3.明天第一件建议）。每行一条，不要序号前缀。',
          userPrompt: facts.slice(0, 700),
          maxTokens: 180,
          timeoutMs: 12_000,
          expectJson: false,
          taskLabel: '夜间本地复盘',
        });
        return res.text
          .split('\n')
          .map((line) => line.replace(/^[-*•0-9.、\s]+/, '').trim())
          .filter(Boolean)
          .slice(0, 3);
      },
    });

    if (bullets.length === 0) return { generated: false, reason: '复盘内容为空' };

    const feedId = `local-recap-${todayKey}`;
    useMuseStore.setState((state) => ({
      feed: [
        {
          id: feedId,
          title: `${todayKey.slice(5)} 本机私密复盘`,
          editionLabel: '端侧晚报 · 仅存本机',
          summaryBullets: bullets,
          isRead: false,
          createdAt: new Date().toISOString(),
        },
        ...state.feed.filter((item) => item.id !== feedId),
      ].slice(0, 180),
    }));

    kv?.set(RECAP_LAST_DAY_KEY, todayKey);
    return { generated: true };
  } catch (err) {
    return {
      generated: false,
      reason: err instanceof Error ? err.message : '复盘生成中断',
    };
  }
}