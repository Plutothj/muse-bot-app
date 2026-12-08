import { NativeModule, requireOptionalNativeModule } from 'expo-modules-core';

export type ReplyableNotification = {
  key: string;
  sender: string;
  app: string;
  preview: string;
  canReply: boolean;
};

export type UsageEntry = { packageName: string; label: string; minutes: number };

export type UiTree = { packageName: string; screenHash: string; nodes: unknown[] };

declare class MuseAndroidAgentModule extends NativeModule {
  hasNotificationAccess(): Promise<boolean>;
  listReplyableNotifications(): Promise<ReplyableNotification[]>;
  replyToNotification(key: string, text: string): Promise<boolean>;
  hasUsageAccess(): Promise<boolean>;
  getUsageSummary(range: string): Promise<UsageEntry[]>;
  hasAccessibilityEnabled(): Promise<boolean>;
  readUiTree(): Promise<UiTree | null>;
  runPhoneUseActions(actions: unknown[]): Promise<{ ok: boolean; steps: number }>;
  stopPhoneUse(): Promise<void>;
}

const MuseAndroidAgent = requireOptionalNativeModule<MuseAndroidAgentModule>('MuseAndroidAgent');

export default MuseAndroidAgent;
