import { AppState } from 'react-native';

import { localAIEngine } from '@/src/ai/local/localAIEngine';
import { useContextStore } from '@/src/store/useContextStore';
import { useMuseStore } from '@/src/store/useMuseStore';
import { useProactiveStore } from '@/src/store/useProactiveStore';
import type { ProactiveDecision } from '@/src/types/context';

import { envelope, isQuietHours } from './ContextEngine';
import { deliverProactiveMessage } from './deliverProactive';
import { buildProactiveFacts, type ReasoningEvent } from './proactiveFacts';
import { gateProposal, type ProactiveProposal, type ProactiveReceipt } from './proactivePolicy';

const MIN_REVIEW_MS = 5 * 60_000;
const HEARTBEAT_MS = 30 * 60_000;
const REVIEW_TTL_MS = 2 * 3_600_000;

function readFacts(events: readonly ReasoningEvent[]) {
  const context = useContextStore.getState();
  const muse = useMuseStore.getState();
  return buildProactiveFacts({ ...context, events, messages: muse.messages, goals: muse.goals, now: Date.now() });
}

function scheduleReview(minutes: number, topic?: string) {
  const now = Date.now();
  const pending = useProactiveStore.getState().pending;
  const expiresAt = pending?.expiresAt ?? now + REVIEW_TTL_MS;
  const requestedAt = now + Math.max(5, Math.min(120, minutes)) * 60_000;
  const dueAt = pending && pending.dueAt > now ? Math.min(requestedAt, pending.dueAt) : requestedAt;
  useProactiveStore.setState({ pending: dueAt < expiresAt ? { dueAt, expiresAt, topic } : null });
}

function recordDecision(eventId: string, proposal: ProactiveProposal): ProactiveDecision {
  const decision: ProactiveDecision = {
    eventId, tier: proposal.action === 'notify' ? 2 : proposal.action === 'feed' ? 1 : 0,
    suppressed: proposal.action === 'silent' || proposal.action === 'defer',
    reason: proposal.reason, title: proposal.title, body: proposal.body,
  };
  useContextStore.setState((state) => ({ decisions: [decision, ...state.decisions].slice(0, 100) }));
  return decision;
}

async function infer(input: string): Promise<ProactiveProposal> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      localAIEngine.evaluateProactive(input),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('主动判断超时')), 15_000); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function evaluateLocalProactivity(events: readonly ReasoningEvent[]): Promise<void> {
  const memory = useProactiveStore.getState();
  const unhandled = events.filter((event) => !(event.eventId in memory.receipts));
  if (!unhandled.length) return;
  const ids = unhandled.map((event) => event.eventId);
  const deliveryId = ids[0];
  const now = Date.now();
  const context = useContextStore.getState();
  const remember = (outcome: ProactiveProposal['action'], topic?: string) => {
    const receipt: ProactiveReceipt = { version: 1, owner: 'device', outcome, deliveryId, at: Date.now(), topic };
    useProactiveStore.getState().remember(ids, receipt);
  };
  if (context.settings.hiddenMode || context.proactivity === 'off') {
    useProactiveStore.setState({ pending: null });
    remember('silent');
    return;
  }
  useProactiveStore.setState({ lastEvaluatedAt: now });
  if (memory.pending && memory.pending.expiresAt <= now) useProactiveStore.setState({ pending: null });
  try {
    const gate = await localAIEngine.canRunLocalSLM();
    if (!gate.ok) throw new Error(gate.reason ?? '端侧模型不可用');
    const latestContext = useContextStore.getState();
    if (latestContext.proactivity === 'off' || latestContext.settings.hiddenMode) {
      remember('silent');
      return;
    }
    if (now - memory.lastEvaluatedAt < MIN_REVIEW_MS) {
      useProactiveStore.setState({ lastEvaluatedAt: memory.lastEvaluatedAt });
      scheduleReview(5, memory.pending?.topic);
      remember('defer');
      return;
    }
    const facts = readFacts(unhandled);
    if (!facts.length) {
      throw new Error('需要云端补充上下文');
    }
    const proposal = await infer(JSON.stringify({
      now: new Date(now).toISOString(), facts,
      reviewTopic: memory.pending?.topic,
      recentTopics: memory.deliveries.slice(0, 6).map(({ topic, at }) => ({ topic, at })),
      feedback: memory.feedback.slice(0, 8),
      attention: { level: latestContext.proactivity, quiet: isQuietHours(latestContext.quietHours) },
    }));
    const current = useContextStore.getState();
    const latest = useProactiveStore.getState();
    const currentFacts = readFacts(unhandled);
    const unchangedIds = currentFacts.filter((fact) => facts.some((before) => before.id === fact.id && before.value === fact.value)).map((fact) => fact.id);
    let result = gateProposal({
      proposal, now: Date.now(), level: current.proactivity, hidden: current.settings.hiddenMode,
      shadow: current.shadowMode, quiet: isQuietHours(current.quietHours),
      busy: Boolean(current.snapshot.calendarHint?.isInMeetingNow || current.snapshot.device.call?.inCall
        || current.snapshot.device.call?.ringing || current.snapshot.motion?.currentActivity === 'automotive'
        || ['carplay', 'car_bluetooth'].includes(current.snapshot.device.audioOutput)),
      background: AppState.currentState !== 'active',
      notificationsGranted: current.snapshot.permissions?.postNotifications === true,
      evidenceIds: unchangedIds,
      muted: latest.feedback.filter((item) => item.action === 'mute_type').map((item) => item.topic),
      deliveries: latest.deliveries,
    });
    if (result.reason === '事实已失效或权限已撤销') {
      result = { ...result, action: 'defer', reviewAfterMinutes: 5 };
    }
    if (result.action === 'defer') scheduleReview(result.reviewAfterMinutes ?? 15, result.topic);
    else useProactiveStore.setState({ pending: null });
    const decision = recordDecision(deliveryId, result);
    remember(result.action, result.topic);
    if (result.action === 'notify' || result.action === 'feed') {
      const delivered = await deliverProactiveMessage({ decision, source: '端侧主动关心', dedupTopic: result.topic });
      if (delivered) useProactiveStore.getState().recordDelivery({
        id: deliveryId, topic: result.topic, at: Date.now(), interrupt: result.action === 'notify',
      });
    }
  } catch {
    if (useProactiveStore.getState().receipts[deliveryId]) return;
    useProactiveStore.getState().remember(ids, null);
    useProactiveStore.setState({ pending: null });
    recordDecision(deliveryId, { action: 'silent', reason: '端侧不可用或输出无效，已交给云端判断',
      confidence: 0, topic: 'fallback', evidenceIds: [], urgency: 'normal' });
  }
}

export function nextProactiveHeartbeat() {
  const context = useContextStore.getState();
  const memory = useProactiveStore.getState();
  const now = Date.now();
  if (AppState.currentState !== 'active' || context.proactivity === 'off' || context.settings.hiddenMode) return null;
  const due = memory.pending && memory.pending.dueAt <= now;
  if (!due && now - memory.lastEvaluatedAt < HEARTBEAT_MS) return null;
  return envelope('heartbeat.periodic', { source: 'proactive_review' });
}
