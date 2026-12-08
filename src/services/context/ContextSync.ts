import { apiFetch } from '@/src/api/http';
import { useContextStore } from '@/src/store/useContextStore';

export async function flushContextEvents(): Promise<{ ok: boolean; sent: number }> {
  const { events } = useContextStore.getState();
  if (events.length === 0) return { ok: true, sent: 0 };

  try {
    await apiFetch<{ ok: boolean; accepted: number; deduped: number }>('/v1/context/events', {
      method: 'POST',
      body: { events },
    });
    useContextStore.setState({
      events: [],
      sync: { online: true, pending: 0, lastSyncedAt: new Date().toISOString() },
    });
    return { ok: true, sent: events.length };
  } catch {
    useContextStore.setState((state) => ({
      sync: { ...state.sync, online: false, pending: state.events.length },
    }));
    return { ok: false, sent: 0 };
  }
}
