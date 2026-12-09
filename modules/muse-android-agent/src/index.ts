import { NativeModule, requireOptionalNativeModule } from 'expo-modules-core';

export type ReplyableNotification = {
  key: string;
  sender: string;
  app: string;
  preview: string;
  canReply: boolean;
};

export type RecentNotification = {
  key: string;
  app: string;
  title: string;
  text: string;
  /** Epoch millis from StatusBarNotification.postTime. */
  postedAt: number;
};

export type UsageEntry = { packageName: string; label: string; minutes: number };

export type UiTree = { packageName: string; screenHash: string; nodes: unknown[] };

declare class MuseAndroidAgentModule extends NativeModule {
  hasNotificationAccess(): Promise<boolean>;
  listReplyableNotifications(): Promise<ReplyableNotification[]>;
  listRecentNotifications(): Promise<RecentNotification[]>;
  replyToNotification(key: string, text: string): Promise<boolean>;
  hasUsageAccess(): Promise<boolean>;
  getUsageSummary(range: string): Promise<UsageEntry[]>;
  hasAccessibilityEnabled(): Promise<boolean>;
  readUiTree(): Promise<UiTree | null>;
  runPhoneUseActions(actions: unknown[]): Promise<{ ok: boolean; steps: number }>;
  stopPhoneUse(): Promise<void>;
  recognizeTextFromUri(uri: string): Promise<{ ok: boolean; text?: string; blocks?: number; message?: string }>;
}

const MuseAndroidAgent = requireOptionalNativeModule<MuseAndroidAgentModule>('MuseAndroidAgent');

export default MuseAndroidAgent;
