import { redactPII } from '@/src/ai/local/piiRedaction';
import type { LiveContextSnapshot, SensingSettings } from '@/src/types/context';
import type { ChatMessage, GoalItem } from '@/src/types/muse';

export type ProactiveFact = Readonly<{ id: string; at: string; value: unknown }>;
export type ReasoningEvent = Readonly<{ eventId: string; type: string; occurredAt: string; payload: Record<string, unknown> }>;

function fresh(at: string | undefined, now: number, minutes: number): at is string {
  if (!at) return false;
  const age = now - Date.parse(at);
  return Number.isFinite(age) && age >= -60_000 && age <= minutes * 60_000;
}

export function buildProactiveFacts(input: Readonly<{
  snapshot: LiveContextSnapshot;
  settings: SensingSettings;
  events: readonly ReasoningEvent[];
  messages: readonly ChatMessage[];
  goals: readonly GoalItem[];
  now: number;
}>): ProactiveFact[] {
  const { snapshot, settings, now } = input;
  if (settings.hiddenMode) return [];
  const facts: ProactiveFact[] = [];
  const permissions = snapshot.permissions;
  const motionAllowed = settings.motion && permissions?.motion === true;
  const healthAllowed = settings.health && ['granted', 'partial'].includes(permissions?.health ?? '');
  const locationAllowed = settings.locationPrecision !== 'off' && permissions?.location !== undefined && permissions.location !== 'denied';
  const calendarAllowed = settings.calendar && permissions?.calendar === true;
  const add = (id: string, at: string | undefined, value: unknown, minutes = 20) => {
    if (value && fresh(at, now, minutes)) facts.push({ id, at, value });
  };
  if (motionAllowed && snapshot.motion?.activityConfidence !== 'low' && snapshot.motion?.currentActivity !== 'unknown') {
    add('motion', snapshot.observedAt?.motion, snapshot.motion);
  }
  if (healthAllowed) add('health', snapshot.observedAt?.health, snapshot.health, 720);
  if (locationAllowed && snapshot.location) {
    add('location', snapshot.location.fixedAt ?? snapshot.observedAt?.location, {
      city: snapshot.location.city, placeTag: snapshot.location.placeTag, isMoving: snapshot.location.isMoving,
    }, 60);
  }
  if (calendarAllowed) add('calendar', snapshot.observedAt?.calendarHint, snapshot.calendarHint);
  if (permissions?.notificationListener) {
    for (const [index, notice] of (snapshot.localSignals?.recentNotices ?? []).slice(0, 3).entries()) {
      add(`notice-${index}`, notice.postedAt, { category: notice.category, summary: notice.summary.slice(0, 100) }, 120);
    }
  }
  for (const event of input.events.slice(-6)) {
    const allowed = event.type.startsWith('activity.') ? motionAllowed
      : event.type === 'health.sedentary_alert' ? motionAllowed
      : event.type.startsWith('health.') ? healthAllowed
      : /^(geofence|location|parking)\./.test(event.type) ? locationAllowed
      : event.type.startsWith('device.') ? settings.device : false;
    if (allowed) add(`event-${event.eventId}`, event.occurredAt, { type: event.type }, 30);
  }
  for (const message of input.messages.filter((item) => item.threadId === 'main' && item.role === 'user' && item.kind === 'text').slice(-3)) {
    add(`message-${message.id}`, message.createdAt, message.content?.slice(0, 150), 120);
  }
  for (const goal of input.goals.filter((item) => item.status === 'active').slice(0, 3)) {
    facts.push({ id: `goal-${goal.id}`, at: new Date(now).toISOString(), value: { title: goal.title.slice(0, 100), progress: goal.progress } });
  }
  return facts.map((fact) => ({ ...fact, value: redactPII(JSON.stringify(fact.value)) }));
}
