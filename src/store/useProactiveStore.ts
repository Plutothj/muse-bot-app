import { createMMKV } from 'react-native-mmkv';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { normalizeTopic, type DeliveryRecord, type ProactiveReceipt } from '@/src/services/context/proactivePolicy';

const mmkv = createMMKV();
type PendingReview = Readonly<{ dueAt: number; expiresAt: number; topic?: string }>;
type Feedback = Readonly<{ topic: string; action: 'helpful' | 'mute_type'; at: number }>;
type ProactiveState = {
  receipts: Record<string, ProactiveReceipt | null>;
  pending: PendingReview | null;
  lastEvaluatedAt: number;
  deliveries: DeliveryRecord[];
  feedback: Feedback[];
  remember: (eventIds: readonly string[], receipt: ProactiveReceipt | null) => void;
  recordDelivery: (entry: DeliveryRecord) => void;
  recordFeedback: (topic: string, action: Feedback['action']) => void;
};

export const useProactiveStore = create<ProactiveState>()(persist((set) => ({
  receipts: {}, pending: null, lastEvaluatedAt: 0, deliveries: [], feedback: [],
  remember: (eventIds, receipt) => set((state) => ({
    receipts: Object.fromEntries(Object.entries({
      ...state.receipts, ...Object.fromEntries(eventIds.map((id) => [id, receipt])),
    }).slice(-300)),
  })),
  recordDelivery: (entry) => set((state) => ({
    deliveries: [entry, ...state.deliveries.filter((item) => item.id !== entry.id && Date.now() - item.at < 86_400_000)].slice(0, 100),
  })),
  recordFeedback: (topic, action) => set((state) => ({
    feedback: [{ topic: normalizeTopic(topic), action, at: Date.now() },
      ...state.feedback.filter((item) => item.topic !== normalizeTopic(topic))].slice(0, 100),
  })),
}), {
  name: 'muse-proactive-reasoning-v1',
  storage: createJSONStorage(() => ({
    getItem: (name: string) => mmkv.getString(name) ?? null,
    setItem: (name: string, value: string) => mmkv.set(name, value),
    removeItem: (name: string) => mmkv.remove(name),
  })),
}));
