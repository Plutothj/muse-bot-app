/**
 * Priority scheduler for on-device SLM inference (Section 6.1 of v2 spec).
 *
 * Guarantees only one local inference runs at a time and ensures lower-priority
 * speculative tasks (P2 suggestions / P3 charging recaps) yield immediately when
 * the user sends a message, finishes dictation, or triggers an approval check.
 */

export type SlmTaskPriority = 'P0' | 'P1' | 'P2' | 'P3';

const PRIORITY_RANK: Record<SlmTaskPriority, number> = {
  P0: 0,
  P1: 1,
  P2: 2,
  P3: 3,
};

export class SlmTaskAbortedError extends Error {
  constructor(label: string) {
    super(`端侧任务已让路取消：${label}`);
    this.name = 'SlmTaskAbortedError';
  }
}

type QueueEntry<T = unknown> = {
  id: number;
  priority: SlmTaskPriority;
  label: string;
  tag?: string;
  aborted: boolean;
  run: (signal: { isAborted: () => boolean }) => Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
};

let seq = 0;
let running: QueueEntry | null = null;
const pending: QueueEntry[] = [];

function sortPending() {
  pending.sort((a, b) => {
    const diff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    return diff !== 0 ? diff : a.id - b.id;
  });
}

function pump() {
  if (running || pending.length === 0) return;
  sortPending();
  const next = pending.shift()!;
  if (next.aborted) {
    next.reject(new SlmTaskAbortedError(next.label));
    pump();
    return;
  }

  running = next;
  const signal = { isAborted: () => next.aborted };

  void next
    .run(signal)
    .then((result) => {
      if (next.aborted) {
        next.reject(new SlmTaskAbortedError(next.label));
      } else {
        next.resolve(result);
      }
    })
    .catch((err) => {
      next.reject(err);
    })
    .finally(() => {
      if (running?.id === next.id) {
        running = null;
      }
      pump();
    });
}

/**
 * Cancels all pending (and marks active) tasks at or below `minPriority`.
 * Call `abortLowerPriority('P2')` the instant the user starts typing or speaking.
 */
export function abortLowerPriority(minPriority: SlmTaskPriority = 'P2'): void {
  const threshold = PRIORITY_RANK[minPriority];
  if (running && PRIORITY_RANK[running.priority] >= threshold) {
    running.aborted = true;
  }
  for (let i = pending.length - 1; i >= 0; i -= 1) {
    const item = pending[i];
    if (PRIORITY_RANK[item.priority] >= threshold) {
      item.aborted = true;
      pending.splice(i, 1);
      item.reject(new SlmTaskAbortedError(item.label));
    }
  }
}

export function enqueueSlmTask<T>(options: {
  priority: SlmTaskPriority;
  label: string;
  tag?: string;
  abortPreviousSameTag?: boolean;
  run: (signal: { isAborted: () => boolean }) => Promise<T>;
}): Promise<T> {
  // P0 user actions automatically preempt queued P2/P3 background work.
  if (options.priority === 'P0') {
    abortLowerPriority('P2');
  } else if (options.priority === 'P1') {
    abortLowerPriority('P3');
  }

  if (options.abortPreviousSameTag && options.tag) {
    if (running && running.tag === options.tag) {
      running.aborted = true;
    }
    for (let i = pending.length - 1; i >= 0; i -= 1) {
      if (pending[i].tag === options.tag) {
        const dropped = pending.splice(i, 1)[0];
        dropped.aborted = true;
        dropped.reject(new SlmTaskAbortedError(dropped.label));
      }
    }
  }

  return new Promise<T>((resolve, reject) => {
    const entry: QueueEntry<T> = {
      id: ++seq,
      priority: options.priority,
      label: options.label,
      tag: options.tag,
      aborted: false,
      run: options.run,
      resolve,
      reject,
    };
    pending.push(entry as QueueEntry);
    pump();
  });
}

export function getSlmQueueSnapshot() {
  return {
    active: running ? { priority: running.priority, label: running.label } : null,
    queuedCount: pending.length,
  };
}