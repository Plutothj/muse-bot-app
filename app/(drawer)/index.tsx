import { BlurTargetView } from 'expo-blur';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import * as Network from 'expo-network';
import { Redirect, router, useNavigation } from 'expo-router';
import { AnimatePresence, MotiView } from 'moti';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { AppState, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareLegendList, useKeyboardChatComposerInset } from '@legendapp/list/keyboard';
import type { LegendListRef } from '@legendapp/list/react-native';
import { KeyboardStickyView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActivitySheet } from '@/src/components/ActivitySheet';
import { MessageActionProvider } from '@/src/components/chat/MessageActionSheet';
import { useSheetBus } from '@/src/components/sheets/sheetBus';
import { alertDialog, confirmDialog } from '@/src/components/sheets/ConfirmSheet';
import { handleOfflineMessage, OfflineTaskQueue } from '@/src/ai/local/offlineBrainAndRecap';
import {
  formatRedactedMemoryContext,
  recallLocalMemories,
} from '@/src/ai/local/localMemoryIndex';
import { getBestAvailablePosition, hasForegroundLocationGrant, isLocationServicesOn } from '@/src/services/device/liveSensors';
import { openLocationSourceSettings } from '@/src/services/permissions/orchestrator';
import {
  buildTranscript,
  TranscriptRow,
  type TranscriptActions,
  type TranscriptItem,
} from '@/src/components/chat/Transcript';
import {
  MultiFunctionalComposer,
  type ComposerAttachment,
  type MentionRef,
  type QuoteReplyRef,
} from '@/src/components/chat/composer/MultiFunctionalComposer';
import { PendingActionCards } from '@/src/components/chat/PendingActionCards';
import { useComposerBlurTarget } from '@/src/components/chat/composer/ComposerUi';
import { MuseHeader } from '@/src/components/MuseHeader';
import { MuseBall } from '@/src/components/museBall/MuseBall';
import { extractEmotionTag } from '@/src/services/agentStatus';
import { readClipboardSignal } from '@/src/services/context/SensorHub';
import { clearDraft, loadDraft, saveDraft } from '@/src/services/composerDraft';
import { useMessagesQuery } from '@/src/api/queries';
import { isAuthError } from '@/src/api/http';
import { uploadAttachment } from '@/src/api/upload';
import { uploadedImageUris } from '@/src/services/chatAttachments';
import { localAIEngine } from '@/src/ai/local/localAIEngine';
import { useLocalModelStore } from '@/src/ai/local/modelManager';
import { showToast } from '@/src/services/toast';
import { useMuseChat } from '@/src/services/useMuseChat';
import {
  extractReasoningMessages,
  extractToolProgressMessages,
} from '@/src/services/syncLiveDataParts';
import { supersedePendingChoiceCards } from '@/src/services/choiceCards';
import { abortCurrentRun } from '@/src/api/runControl';
import { enqueueOutbox, removeOutbox } from '@/src/db/outbox';
import { onSharedIntake, type SharedIntake } from '@/src/services/share/useShareIntake';
import { useMuseStore } from '@/src/store/useMuseStore';
import { useContextStore } from '@/src/store/useContextStore';
import { loadOnboarding } from '@/src/store/useOnboardingStore';
import { FlatRadii, useFlatPalette } from '@/src/theme/flat';
import { ComposerMetrics, HeaderMetrics } from '@/src/theme/surfaces';
import type { ChatMessage } from '@/src/types/muse';
import { MotionPresets } from '@/src/theme/motion';

const BOTTOM_THRESHOLD = 80;

async function pickImages(): Promise<ComposerAttachment[]> {
  const ImagePicker = await import('expo-image-picker');
  const result = await ImagePicker.launchImageLibraryAsync({ quality: 0.8, allowsMultipleSelection: true });
  if (result.canceled) return [];
  return result.assets.map((asset, index) => ({
    id: `img-${Date.now()}-${index}`,
    kind: 'image' as const,
    uri: asset.uri,
    name: asset.fileName ?? 'image.jpg',
    uploadProgress: 100,
  }));
}

/**
 * Camera capture.
 *
 * The 拍照 entry used to call the library picker, so tapping the camera icon
 * opened the gallery — a visible lie. This asks for the camera permission and
 * launches the real capture UI.
 */
async function capturePhoto(
  onNeedCameraPermission: () => void,
): Promise<ComposerAttachment[]> {
  const ImagePicker = await import('expo-image-picker');
  const current = await ImagePicker.getCameraPermissionsAsync();
  if (!current.granted) {
    if (current.canAskAgain === false) {
      onNeedCameraPermission();
      return [];
    }
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      onNeedCameraPermission();
      return [];
    }
  }
  const result = await ImagePicker.launchCameraAsync({ quality: 0.8 });
  if (result.canceled) return [];
  return result.assets.map((asset, index) => ({
    id: `cam-${Date.now()}-${index}`,
    kind: 'image' as const,
    uri: asset.uri,
    name: asset.fileName ?? `photo-${Date.now()}.jpg`,
    uploadProgress: 100,
  }));
}

/**
 * Current location as a chip, backed by our GMS-free native provider.
 */
async function pickLocation(
  onNeedLocationPermission: () => void,
): Promise<ComposerAttachment[]> {
  if (!(await hasForegroundLocationGrant())) {
    onNeedLocationPermission();
    return [];
  }
  if (!(await isLocationServicesOn())) {
    void confirmDialog({
      title: '系统定位开关已关闭',
      message: '请先打开手机「位置信息」总开关后重试。',
      confirmLabel: '去打开',
    }).then((open) => {
      if (open) void openLocationSourceSettings();
    });
    return [];
  }
  const position = await getBestAvailablePosition({ forceFresh: true });
  if (!position) {
    void alertDialog({
      title: '暂时取不到位置',
      message: '请在「设置 → 情境感知」检查定位状态，或到窗边重试。',
    });
    return [];
  }
  const { latitude, longitude } = position.coords;
  return [
    {
      id: `loc-${Date.now()}`,
      kind: 'location' as const,
      uri: `geo:${latitude},${longitude}`,
      name: `位置 ${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
      uploadProgress: 100,
    },
  ];
}

async function pickFiles(): Promise<ComposerAttachment[]> {
  const DocumentPicker = await import('expo-document-picker');
  const result = await DocumentPicker.getDocumentAsync({ multiple: true });
  if (result.canceled) return [];
  return result.assets.map((asset, index) => ({
    id: `doc-${Date.now()}-${index}`,
    kind: 'file' as const,
    uri: asset.uri,
    name: asset.name,
    uploadProgress: 100,
  }));
}

/**
 * Best-effort connectivity probe.
 *
 * `isInternetReachable` is often `undefined` on Android, so only an explicit
 * `false` counts as offline. Any probe failure assumes online: the normal send
 * path surfaces real network errors better than a false offline reply would.
 */
async function isDeviceOnline(): Promise<boolean> {
  try {
    const net = await Network.getNetworkStateAsync();
    return net.isConnected !== false && net.isInternetReachable !== false;
  } catch {
    return true;
  }
}

export default function ChatScreen() {
  const palette = useFlatPalette();
  const sheets = useSheetBus();
  const navigation = useNavigation<any>();
  const { hasCompletedOnboarding } = loadOnboarding();
  const blurTargetRef = useComposerBlurTarget();
  const insets = useSafeAreaInsets();
  // The header floats over the transcript, so the list has to start below it.
  const headerClearance =
    insets.top +
    HeaderMetrics.contentPaddingTop +
    HeaderMetrics.minRowHeight +
    HeaderMetrics.contentPaddingBottom +
    12;

  const activeThreadId = useMuseStore((s) => s.activeThreadId);
  const allMessages = useMuseStore((s) => s.messages);
  const sideChats = useMuseStore((s) => s.sideChats);
  const addMessage = useMuseStore((s) => s.addMessage);
  const mergeMessages = useMuseStore((s) => s.mergeMessages);

  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  /** Quoted message / briefing / library doc for the "引用" card in the composer. */
  const [quoteReply, setQuoteReply] = useState<QuoteReplyRef | null>(null);
  const [mentioned, setMentioned] = useState<MentionRef[]>([]);
  const [showJumpPill, setShowJumpPill] = useState(false);
  const [clipboardHint, setClipboardHint] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  /**
   * OCR sidecar of a shared image, if one is attached. Drives the composer's
   * "local text / original image" switch.
   */
  const shareOcr = useMemo(() => {
    const item = attachments.find(
      (attachment) => attachment.kind === 'image' && attachment.ocrText && attachment.ocrRoute,
    );
    if (!item?.ocrText || !item.ocrRoute) return null;
    return { chars: item.ocrText.length, mode: item.ocrRoute };
  }, [attachments]);
  const listRef = useRef<LegendListRef | null>(null);
  const webListRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const composerWrapRef = useRef<ComponentRef<typeof View> | null>(null);
  const isAtBottomRef = useRef(true);
  const activityRef = useRef<any>(null);
  const sendLockRef = useRef(false);
  const lastSentRef = useRef<{ fingerprint: string; at: number } | null>(null);
  const bottomInset = Math.max(insets.bottom, ComposerMetrics.bottomGap);
  const { contentInsetEndAdjustment, onComposerLayout } = useKeyboardChatComposerInset(
    listRef,
    composerWrapRef,
    bottomInset + 76,
  );

  const { messages, sendMessage, status: chatStatus, error, clearError, stop } = useMuseChat(activeThreadId);
  const isStreaming = chatStatus === 'streaming' || chatStatus === 'submitted';

  // Kept in a ref so the reconnect listener never re-subscribes on every stream
  // frame (the AI SDK returns a new sendMessage identity each render).
  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;

  /**
   * Replays tasks collected while offline (v2 spec 5.4) as soon as the device
   * is back online. `OfflineTaskQueue.flush` removes each task after a
   * successful send, so overlapping network events cannot double-submit.
   */
  useEffect(() => {
    let disposed = false;

    const flushOfflineQueue = async () => {
      if (disposed || OfflineTaskQueue.list().length === 0) return;
      if (!(await isDeviceOnline())) return;
      const sent = await OfflineTaskQueue.flush(async (task) => {
        await sendMessageRef.current({
          id: `offline-${task.id}`,
          role: 'user',
          parts: [{ type: 'text', text: task.userPrompt }],
        });
      });
      if (!disposed && sent > 0) showToast(`已提交 ${sent} 条离线任务`);
    };

    void flushOfflineQueue();
    const subscription = Network.addNetworkStateListener((state) => {
      if (state.isConnected && state.isInternetReachable !== false) {
        void flushOfflineQueue();
      }
    });
    return () => {
      disposed = true;
      subscription.remove();
    };
  }, []);
  const agentStatus = useMuseStore((s) => s.status);
  const feed = useMuseStore((s) => s.feed);
  const goals = useMuseStore((s) => s.goals);
  const workflows = useMuseStore((s) => s.workflows);
  const ideas = useMuseStore((s) => s.ideas);
  const artifacts = useMuseStore((s) => s.artifacts);
  const seenSpaceIds = useMuseStore((s) => s.seenSpaceIds);
  const seenInitialized = useMuseStore((s) => s.seenInitialized);
  const removeMessage = useMuseStore((s) => s.removeMessage);
  const consumePendingSend = useMuseStore((s) => s.consumePendingSend);
  const pendingComposerDraft = useMuseStore((s) => s.pendingComposerDraft);
  const consumePendingComposerDraft = useMuseStore((s) => s.consumePendingComposerDraft);
  const requestComposerFocus = useMuseStore((s) => s.requestComposerFocus);
  const setActiveThread = useMuseStore((s) => s.setActiveThread);
  const renameSideChat = useMuseStore((s) => s.renameSideChat);

  /**
   * Long-press actions on any bubble: copy, quote back into the composer, or
   * delete. Copy uses the system clipboard directly; the clipboard *intake* path
   * stays privacy-gated, this is only the outbound direction the user asked for.
   */
  const messageActions = useMemo<TranscriptActions>(
    () => ({
      onCopy: (text) => {
        void Clipboard.setStringAsync(text);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      },
      onQuote: (item) =>
        setQuoteReply({
          messageId: item.id,
          role: item.role,
          previewText: item.text.slice(0, 120),
        }),
      onDelete: (id) => {
        // No extra confirmation here: the sheet's delete row flips to
        // "确认删除？" on first tap, so the two-step stays inside one surface
        // instead of stacking a system Alert over a custom sheet.
        removeMessage(id);
      },
    }),
    [removeMessage],
  );

  /**
   * Persists completed agent replies. The live AI SDK list only holds the
   * in-flight turn; without this the reply vanishes on the next send and side
   * chats never accumulate history.
   */
  const persistedAssistantIds = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (isStreaming) return;

    for (const message of messages) {
      if (message.role !== 'assistant') continue;
      if (persistedAssistantIds.current.has(message.id)) continue;

      const text = (message.parts ?? [])
        .filter((part) => part.type === 'text' && 'text' in part)
        .map((part) => (part as { text: string }).text)
        .join('');
      if (!extractEmotionTag(text).cleaned.trim()) continue;

      persistedAssistantIds.current.add(message.id);
      const alreadyStored = useMuseStore
        .getState()
        .messages.some(
          (item) => item.id === message.id && (item.content ?? '').trim() === text.trim(),
        );
      if (alreadyStored) continue;
      addMessage({
        id: message.id,
        threadId: activeThreadId,
        role: 'agent',
        kind: 'text',
        content: text,
        createdAt: new Date().toISOString(),
      });
    }
  }, [messages, isStreaming, activeThreadId, addMessage]);

  /**
   * Backfills history the device no longer has.
   *
   * MMKV keeps the whole store, but a fresh install (or a wiped cache) starts
   * empty while the cloud still holds the thread. Pulling the last page and
   * merging by id closes that gap without duplicating anything.
   */
  const serverHistory = useMessagesQuery(activeThreadId, hasCompletedOnboarding);
  useEffect(() => {
    const rows = serverHistory.data;
    if (!rows || rows.length === 0) return;

    const mapped: ChatMessage[] = [];
    for (const row of rows) {
      const parts = Array.isArray(row.parts) ? row.parts : [];
      const text = parts
        .filter(
          (part): part is { type: 'text'; text: string } =>
            Boolean(part) &&
            typeof part === 'object' &&
            (part as { type?: string }).type === 'text' &&
            typeof (part as { text?: unknown }).text === 'string',
        )
        .map((part) => part.text)
        .join('');
      const fileUris = parts
        .filter(
          (part): part is { type: 'file'; url: string; mediaType?: string } =>
            part !== null &&
            typeof part === 'object' &&
            (part as { type?: string }).type === 'file' &&
            typeof (part as { url?: unknown }).url === 'string' &&
            (!('mediaType' in part) || (typeof part.mediaType === 'string' && part.mediaType.startsWith('image/'))),
        )
        .map((part) => part.url);
      const role = row.role === 'user' ? 'user' : row.role === 'assistant' ? 'agent' : 'system';
      if (role === 'agent') {
        mapped.push(
          ...extractReasoningMessages(parts, {
            threadId: activeThreadId,
            parentMessageId: row.id,
            createdAt: row.createdAt,
          }),
        );
        mapped.push(
          ...extractToolProgressMessages(parts, {
            threadId: activeThreadId,
            parentMessageId: row.id,
            createdAt: row.createdAt,
          }),
        );
      }
      const cleaned = role === 'agent' ? extractEmotionTag(text).cleaned.trim() : text.trim();
      if (!cleaned && fileUris.length === 0) continue;
      mapped.push({
        id: row.id,
        threadId: activeThreadId,
        role,
        kind: 'text',
        content: cleaned || '图片',
        ...(fileUris.length > 0 ? { attachmentUris: fileUris } : {}),
        createdAt: row.createdAt,
      });
    }
    if (mapped.length > 0) mergeMessages(activeThreadId, mapped);
  }, [serverHistory.data, activeThreadId, mergeMessages]);

  /**
   * Pull anything that landed while the app was backgrounded.
   *
   * Android suspends the SSE stream when the app leaves the foreground, but the
   * server keeps generating and persists the finished reply. Without a refetch
   * on resume the user returns to a conversation that looks unanswered until
   * some later poll happens to fire.
   *
   * `mergeMessages` is idempotent by message id, so refetching the same window
   * cannot duplicate bubbles.
   */
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void serverHistory.refetch();
    });
    return () => subscription.remove();
  }, [serverHistory]);

  // Only this thread's persisted history feeds the list.
  const history = useMemo(
    () => allMessages.filter((message) => message.threadId === activeThreadId),
    [allMessages, activeThreadId],
  );

  const liveMessages = useMemo(() => messages.filter((message) => message.role !== 'system'), [messages]);
  const items = useMemo(
    () => buildTranscript(history, liveMessages, isStreaming),
    [history, liveMessages, isStreaming],
  );

  const activeSideChat = sideChats.find((chat) => chat.id === activeThreadId);
  const threadTitle = activeThreadId === 'main' ? null : activeSideChat?.title ?? '侧边对话';

  const scrollToBottom = useCallback((animated = true) => {
    if (Platform.OS === 'web') {
      webListRef.current?.scrollToEnd?.({ animated });
    } else {
      void listRef.current?.scrollToEnd?.({ animated });
    }
    isAtBottomRef.current = true;
    setShowJumpPill(false);
  }, []);

  // Switching threads must reset the scroll anchor so we don't inherit the
  // previous conversation's "at bottom" state. Drafts are swapped in the same
  // pass: text typed in one thread must not leak into another.
  useEffect(() => {
    isAtBottomRef.current = true;
    setShowJumpPill(false);
    setInput(loadDraft(activeThreadId));
    setQuoteReply(null);
    setMentioned([]);
    requestAnimationFrame(() => scrollToBottom(false));
  }, [activeThreadId, scrollToBottom]);

  /**
   * Drains a prefilled composer draft + quote card requested by Feed or Library.
   * Uses the store handoff so navigating back to `'main'` reliably updates
   * `input`, `quoteReply`, and `mentioned` even when `activeThreadId` is already `'main'`.
   */
  useEffect(() => {
    if (!pendingComposerDraft) return;
    const draft = consumePendingComposerDraft();
    if (!draft) return;
    if (draft.threadId && draft.threadId !== activeThreadId) {
      setActiveThread(draft.threadId);
    }
    setInput(draft.text);
    saveDraft(draft.threadId || activeThreadId, draft.text);
    setQuoteReply(draft.quote ?? null);
    if (draft.mentions && draft.mentions.length > 0) {
      setMentioned((prev) => {
        const next = [...prev];
        for (const m of draft.mentions ?? []) {
          if (!next.some((item) => item.id === m.id)) next.push(m);
        }
        return next;
      });
    }
    requestComposerFocus();
  }, [pendingComposerDraft, consumePendingComposerDraft, activeThreadId, setActiveThread, requestComposerFocus]);

  // Clipboard is only inspected on foreground and only locally; the user must
  // tap the pill before anything is sent (privacy red line).
  useEffect(() => {
    const clipboardEnabled = useContextStore.getState().settings.clipboard;
    if (!clipboardEnabled) return;
    let cancelled = false;

    void readClipboardSignal().then((match) => {
      if (!cancelled && match) setClipboardHint(match);
    });

    return () => {
      cancelled = true;
    };
  }, [activeThreadId]);

  /**
   * Drains a send requested by another screen.
   *
   * Idea cards and the onboarding first task set this; the actual send has to
   * happen here because this is the only place holding a live chat transport.
   * Runs after `handleSend` is defined so the callback is in scope.
   */
  useEffect(() => {
    if (activeThreadId !== 'main') return;
    const pending = consumePendingSend();
    if (!pending || pending.threadId !== activeThreadId) return;
    void handleSend({ text: pending.text });
    // handleSend is recreated each render but only depends on stable stores;
    // keying on the thread avoids re-running it on every streamed token.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeThreadId, consumePendingSend]);

  async function handleSend(payload: {
    text: string;
    attachments?: ComposerAttachment[];
    quoteMessageId?: string;
    mentionedIds?: string[];
  }) {
    const value = payload.text.trim();
    const files = payload.attachments ?? [];
    if (!value && files.length === 0 && mentioned.length === 0) return;

    const fingerprint = `${activeThreadId}::${value}::${files.map((f) => f.uri).join('|')}::${quoteReply?.messageId ?? ''}`;
    const now = Date.now();
    if (sendLockRef.current) return;
    if (
      lastSentRef.current &&
      lastSentRef.current.fingerprint === fingerprint &&
      now - lastSentRef.current.at < 1500
    ) {
      return;
    }
    sendLockRef.current = true;
    lastSentRef.current = { fingerprint, at: now };

    // Quote & mentions are consumed by this send.
    const quoted = quoteReply;
    const activeMentions = [...mentioned];
    setInput('');
    setAttachments([]);
    setQuoteReply(null);
    setMentioned([]);
    clearDraft(activeThreadId);
    isAtBottomRef.current = true;

    const textRoute = files.filter(
      (file) => file.kind === 'image' && file.ocrRoute === 'text' && file.ocrText?.trim(),
    );
    const textRouteIds = new Set(textRoute.map((file) => file.id));
    const uploadFiles = files.filter((file) => !textRouteIds.has(file.id));

    // Offline brain (v2 spec 5.4) only takes plain text; attachments still need
    // the normal upload path so their failure stays visible.
    const offlineMode = files.length === 0 && Boolean(value) && !(await isDeviceOnline());

    const uploads = Promise.all(
      uploadFiles.map((file) =>
        uploadAttachment({
          uri: file.uri,
          name: file.name,
          kind: file.kind,
        }),
      ),
    ).then((results) => results.filter((item): item is NonNullable<typeof item> => item !== null));

    const clientMessageId = `user-${Date.now()}`;

    const displayMentionPrefix =
      activeMentions.length > 0 ? activeMentions.map((m) => `@${m.title}`).join(' ') + ' ' : '';
    addMessage({
      id: clientMessageId,
      threadId: activeThreadId,
      role: 'user',
      kind: 'text',
      content: `${displayMentionPrefix}${value || files.map((file) => file.name).join('、')}`.trim(),
      createdAt: new Date().toISOString(),
      deliveryState: isStreaming ? 'queued' : 'sent',
      attachmentNames: files.map((file) => file.name),
      attachmentUris: files.filter((file) => file.kind === 'image').map((file) => file.uri),
    });
    requestAnimationFrame(() => scrollToBottom(true));

    // Offline: answer from the on-device brain and queue anything that needs the
    // cloud, instead of letting the stream request fail.
    if (offlineMode) {
      const offline = await handleOfflineMessage(value).catch(() => null);
      addMessage({
        id: `agent-offline-${Date.now()}`,
        threadId: activeThreadId,
        role: 'agent',
        kind: 'text',
        content: offline?.replyText ?? '当前处于离线模式，网络恢复后我再帮你处理。',
        createdAt: new Date().toISOString(),
      });
      requestAnimationFrame(() => scrollToBottom(true));
      showToast(
        offline?.queuedTask ? '已存入离线待执行队列' : '离线模式：已由本机大脑回复',
        'info',
      );
      sendLockRef.current = false;
      return;
    }

    const ocrBlock = textRoute
      .map((file) => `[本地识别：${file.name}]\n${file.ocrText?.trim() ?? ''}`)
      .join('\n\n');
    const quoteBody = quoted
      ? (quoted.fullContext ?? quoted.previewText).replace(/\n+/g, ' ').slice(0, 600)
      : '';
    const quotedLine =
      quoted && quoted.messageId
        ? `> 引用${quoted.title ? `「${quoted.title}」` : ''}：${quoteBody}\n`
        : '';
    const mentionLines = activeMentions
      .map((m) =>
        m.kind === 'artifact'
          ? `[引用资料库文档：${m.title}](${m.fileUrl ?? m.id})`
          : `[引用目标：${m.title}]`,
      )
      .join('\n');
    const retryText = [quotedLine, mentionLines, value, ocrBlock].filter(Boolean).join('\n');

    try {
      const uploaded = await uploads;

      const localMessage = useMuseStore.getState().messages.find((message) => message.id === clientMessageId);
      if (localMessage && uploaded.some((file) => file.kind === 'image' && file.url)) {
        addMessage({ ...localMessage, attachmentUris: uploadedImageUris(files, uploaded) });
      }

      if (uploaded.length < uploadFiles.filter((file) => file.kind !== 'location').length) {
        setUploadError('部分附件未上传成功，请重新发送失败的图片或文件');
        showToast('图片/文件上传失败，请检查网络与登录状态');
      }

      const attachmentLines = uploaded
        .filter((file) => file.kind !== 'image')
        .map((file) => `[附件 ${file.name}](${file.url ?? file.fileId})`)
        .join('\n');
      const imageParts = uploaded
        .filter((file) => file.kind === 'image' && file.url)
        .map((file) => ({
          type: 'file' as const,
          mediaType: file.mimeType ?? 'image/jpeg',
          filename: file.name,
          url: file.url as string,
        }));
      const base = [mentionLines, value, ocrBlock, attachmentLines].filter(Boolean).join('\n\n');
      const finalBase = base || (imageParts.length > 0 ? '请查看我发送的图片并回复。' : '');
      const text = quotedLine ? `${quotedLine}\n${finalBase}` : finalBase;

      // Silent on-device recall (v2 spec 5.1): only PII-redacted snippets ride
      // along with the prompt, so the cloud "remembers" without a full-context
      // upload. Recall failures never block the send.
      let memoryBlock = '';
      if (value.trim().length >= 2) {
        const recalled = await recallLocalMemories(value, { topK: 3, minScore: 0.56 }).catch(
          () => [],
        );
        memoryBlock = formatRedactedMemoryContext(recalled);
      }
      const outboundText = memoryBlock
        ? `${text}\n\n【本机相关记忆（已脱敏）】\n${memoryBlock}`
        : text;

      supersedePendingChoiceCards(activeThreadId);

      // Release the re-entry lock as soon as the stream request is dispatched;
      // the 1500ms fingerprint window still blocks duplicate double-taps
      // without preventing the user from queuing a distinct follow-up turn.
      const sendPromise = sendMessage({
        id: clientMessageId,
        role: 'user',
        parts: [{ type: 'text', text: outboundText }, ...imageParts],
      });
      sendLockRef.current = false;
      await sendPromise;
      void removeOutbox(`outbox-${clientMessageId}`).catch(() => undefined);

      // Local zero-cloud-token side-chat naming after 2 user turns.
      if (
        activeThreadId !== 'main' &&
        activeSideChat?.title === '新对话' &&
        useLocalModelStore.getState().preprocess.enableAutoTitle
      ) {
        const userTurns = history.filter((m) => m.role === 'user').length + 1;
        if (userTurns >= 2 && (value || quoted?.title)) {
          const sample = `${history
            .filter((m) => m.role === 'user')
            .slice(-1)
            .map((m) => m.content ?? '')
            .join(' ')} ${value}`.trim();
          void localAIEngine
            .runStructuredTask<string>('chat_title', sample, {
              preferLocal: true,
              allowCloudFallback: false,
              triggerSource: '侧边对话自动起名',
            })
            .then((res) => {
              if (res.data) renameSideChat(activeThreadId, res.data);
            })
            .catch(() => undefined);
        }
      }
    } catch {
      sendLockRef.current = false;
      void enqueueOutbox({
        threadId: activeThreadId,
        text: retryText,
        clientMessageId,
      }).catch((error) => console.warn('[chat] outbox enqueue failed', error));
    } finally {
      sendLockRef.current = false;
    }
  }

  // Share-sheet intake: prefill rather than auto-send, because the user may
  // have shared the wrong screenshot and should see what will be asked.
  useEffect(() => {
    return onSharedIntake((intake: SharedIntake) => {
      // Shared images arrive with a local OCR sidecar. Text-heavy screenshots
      // default to the text route; charts/photos keep the original image. The
      // composer chip flips the route before sending.
      const firstImageIndex = intake.files.findIndex((file) => file.kind === 'image');
      const sharedAttachments: ComposerAttachment[] = intake.files.map((file, index) => ({
        id: `share-${intake.intakeId}-${index}`,
        kind: file.kind,
        uri: file.uri,
        name: file.name,
        uploadProgress: 100,
        ...(index === firstImageIndex && intake.ocrText
          ? { ocrText: intake.ocrText, ocrRoute: intake.route ?? 'image' }
          : {}),
      }));

      if (sharedAttachments.length > 0) {
        setAttachments((current) => [...current, ...sharedAttachments].slice(0, 6));
      }
      // Composer is controlled by `input`, so setting it is enough to show the
      // suggestion. The old code reused `clipboardHint` for this, which made the
      // clipboard pill's "查一下" action insert the share label as if it were a
      // tracking number; clear it instead.
      setInput(intake.analysis.suggestedPrompt);
      setClipboardHint(null);
    });
  }, []);

  const emptyState = useMemo(
    () =>
      items.length === 0 ? (
        <View style={styles.emptyChat}>
          {/* A 96px stage, not the 46px header chip: this is the one place in
              the chat where the orb gets enough room for ribbons, confetti and
              gaze tracking to actually read. */}
          <View style={styles.emptyOrb}>
            <MuseBall size={96} emotion="02" />
          </View>
          <Text style={[styles.emptyChatTitle, { color: palette.textSecondary }]}>
            开始你的第一次对话
          </Text>
          <Text style={[styles.emptyChatBody, { color: palette.textTertiary }]}>
            告诉我你想完成什么，剩下的交给我
          </Text>
        </View>
      ) : null,
    [items.length, palette.textSecondary, palette.textTertiary],
  );

  // Render rows directly without per-item MotiView transform/scale animations:
  // animated wrappers inside virtualized cells delay layout measurement and
  // leave large vertical blank gaps when mixed-height bubbles recycle.
  const renderItem = useCallback(
    ({ item }: { item: TranscriptItem }) => (
      <TranscriptRow item={item} palette={palette} actions={messageActions} />
    ),
    [palette, messageActions],
  );

  if (!hasCompletedOnboarding) {
    return <Redirect href="/(onboarding)/welcome" />;
  }

  return (
    <MessageActionProvider onDelete={removeMessage} onQuote={messageActions.onQuote}>
    <View style={[styles.container, { backgroundColor: palette.canvas }]}>
      {/* Whisper-light ice-blue breathing halo behind the Muse orb; melts
          completely into pure canvas so the transcript stays crisp white. */}
      <LinearGradient
        pointerEvents="none"
        colors={[palette.chatAuraStart, palette.chatAuraMid, palette.chatAuraEnd]}
        locations={[0, 0.45, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={styles.topAura}
      />
      <MuseHeader
        onActivityPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          activityRef.current?.present();
        }}
        onDrawerPress={() => navigation.openDrawer()}
        backToChat={activeThreadId !== 'main'}
        onBackToChatPress={() => setActiveThread('main')}
        title={threadTitle}
        showBadge={
          agentStatus.pendingApprovalCount > 0 ||
          feed.some((item) => !item.isRead) ||
          (seenInitialized.goals && goals.some((g) => !seenSpaceIds.goals.includes(g.id))) ||
          (seenInitialized.workflows && workflows.some((w) => !seenSpaceIds.workflows.includes(w.id))) ||
          (seenInitialized.ideas && ideas.some((i) => !seenSpaceIds.ideas.includes(i.id))) ||
          (seenInitialized.library && artifacts.some((a) => !seenSpaceIds.library.includes(a.id)))
        }
        badgeColor={agentStatus.pendingApprovalCount > 0 ? palette.warning : palette.primary}
      />

      {/* Wrapping the transcript in BlurTargetView is what lets the composer's
          BlurView actually sample the scrolling content underneath it on
          Android. Without this ref expo-blur falls back to no blur.
          `box-none` keeps the wrapper from swallowing taps meant for cards. */}
      <BlurTargetView ref={blurTargetRef} style={styles.list} pointerEvents="box-none">
      {Platform.OS === 'web' ? (
        <ScrollView
          ref={webListRef}
          style={styles.list}
          contentContainerStyle={[
            styles.listContent,
            { paddingTop: headerClearance, paddingBottom: bottomInset + 100 },
          ]}
          showsVerticalScrollIndicator={false}
          onScroll={(event) => {
            const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
            const distance = contentSize.height - contentOffset.y - layoutMeasurement.height;
            isAtBottomRef.current = distance < BOTTOM_THRESHOLD;
            if (isAtBottomRef.current) setShowJumpPill(false);
          }}
          scrollEventThrottle={16}>
          {emptyState}
          {items.map((item) => (
            <View key={item.id}>{renderItem({ item })}</View>
          ))}
        </ScrollView>
      ) : (
        <KeyboardAwareLegendList<TranscriptItem>
          key={activeThreadId}
          ref={listRef}
          data={items}
          renderItem={renderItem}
          keyExtractor={(item) => item.id}
          getItemType={(item) => item.kind}
          estimatedItemSize={76}
          ListEmptyComponent={emptyState ?? undefined}
          style={styles.list}
          contentContainerStyle={{ paddingTop: headerClearance, paddingBottom: 12 }}
          contentInsetEndAdjustment={contentInsetEndAdjustment}
          keyboardOffset={insets.bottom}
          keyboardLiftBehavior="always"
          alignItemsAtEnd
          initialScrollAtEnd
          maintainScrollAtEnd
          maintainScrollAtEndThreshold={0.25}
          maintainVisibleContentPosition
          recycleItems={false}
          showsVerticalScrollIndicator={false}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          scrollEventThrottle={16}
          onScroll={(event) => {
            const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
            const distance = contentSize.height - contentOffset.y - layoutMeasurement.height;
            const atBottom = distance < BOTTOM_THRESHOLD;
            isAtBottomRef.current = atBottom;
            setShowJumpPill((prev) => {
              const next = !atBottom && items.length > 0;
              return prev === next ? prev : next;
            });
          }}
        />
      )}
      </BlurTargetView>

      {(() => {
        const composerDock = (
          <>
            <AnimatePresence>
              {showJumpPill && (
                <MotiView
                  from={{ opacity: 0, translateY: 12 }}
                  animate={{ opacity: 1, translateY: 0 }}
                  exit={{ opacity: 0, translateY: 12 }}
                  transition={MotionPresets.springSmooth}
                  style={styles.jumpWrap}>
                  <Pressable
                    onPress={() => scrollToBottom()}
                    style={[styles.jumpPill, { backgroundColor: palette.primary }]}>
                    <Text style={{ color: palette.bubbleUserText, fontSize: 12, fontWeight: '600' }}>
                      ↓ 回到最新消息
                    </Text>
                  </Pressable>
                </MotiView>
              )}
            </AnimatePresence>

            <View
              ref={composerWrapRef}
              onLayout={onComposerLayout}
              style={{ paddingBottom: bottomInset }}>
              {uploadError ? (
                <Pressable
                  onPress={() => setUploadError(null)}
                  style={[styles.errorBar, { backgroundColor: palette.warningSoft }]}>
                  <Text style={{ color: palette.warning, fontSize: 12 }}>{uploadError}（点击关闭）</Text>
                </Pressable>
              ) : null}

              {error ? (
                <View style={[styles.errorBar, { backgroundColor: palette.surfaceAlt }]}>
                  <Text style={{ color: palette.danger, fontSize: 12 }}>{error.message}</Text>
                  <View style={{ flexDirection: 'row', gap: 16, marginTop: 6 }}>
                    {isAuthError(error) ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="前往服务器设置配置访问令牌"
                        onPress={() => {
                          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                          clearError();
                          router.push({ pathname: '/settings/infra', params: { tab: 'server' } } as never);
                        }}>
                        <Text style={{ color: palette.primary, fontSize: 12, fontWeight: '600' }}>
                          配置访问令牌
                        </Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="关闭发送错误提示"
                      onPress={() => {
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        clearError();
                      }}>
                      <Text style={{ color: palette.textSecondary, fontSize: 12 }}>关闭</Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}

              <PendingActionCards threadId={activeThreadId} />

              <MultiFunctionalComposer
                threadId={activeThreadId}
                value={input}
                onChangeText={(text) => {
                  setInput(text);
                  saveDraft(activeThreadId, text);
                }}
                isAgentStreaming={isStreaming}
                attachments={attachments}
                quoteReply={quoteReply}
                mentioned={mentioned}
                onClearQuote={() => setQuoteReply(null)}
                onAddMention={(item) =>
                  setMentioned((prev) => (prev.some((m) => m.id === item.id) ? prev : [...prev, item]))
                }
                onRemoveMention={(id) =>
                  setMentioned((prev) => prev.filter((item) => item.id !== id))
                }
                onAddAttachments={(next) =>
                  setAttachments((current) => [...current, ...next].slice(0, 6))
                }
                onRemoveAttachment={(id) =>
                  setAttachments((current) => current.filter((item) => item.id !== id))
                }
                onSend={handleSend}
                onStopStreaming={() => {
                  void abortCurrentRun();
                  stop();
                }}
                onOpenRealtimeVoice={() => router.push('/voice' as never)}
                onPickImage={pickImages}
                onCapturePhoto={() =>
                  capturePhoto(() => sheets.openPermissionPrimer('camera'))
                }
                onPickLocation={() =>
                  pickLocation(() => sheets.openPermissionPrimer('location'))
                }
                onPickFile={pickFiles}
                clipboardHint={clipboardHint}
                onAcceptClipboard={() => {
                  if (!clipboardHint) return;
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setInput((current) => `帮我查一下 ${clipboardHint} 的动态。${current}`);
                  setClipboardHint(null);
                }}
                shareOcr={shareOcr}
                onToggleShareRoute={() =>
                  setAttachments((current) =>
                    current.map((item) =>
                      item.ocrText && item.ocrRoute
                        ? { ...item, ocrRoute: item.ocrRoute === 'text' ? 'image' : 'text' }
                        : item,
                    ),
                  )
                }
              />
            </View>
          </>
        );

        return Platform.OS === 'web' ? (
          <View style={styles.composerOverlay} pointerEvents="box-none">
            {composerDock}
          </View>
        ) : (
          <KeyboardStickyView
            offset={{ closed: 0, opened: insets.bottom }}
            style={styles.composerOverlay}
            pointerEvents="box-none">
            {composerDock}
          </KeyboardStickyView>
        );
      })()}

      <ActivitySheet ref={activityRef} />
    </View>
    </MessageActionProvider>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  topAura: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 220,
  },
  list: { flex: 1 },
  listContent: { paddingBottom: ComposerMetrics.listPaddingBottom },
  composerOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  errorBar: { marginHorizontal: 16, marginBottom: 6, borderRadius: 10, padding: 8 },
  jumpWrap: { alignItems: 'center', marginBottom: 8 },
  jumpPill: { borderRadius: FlatRadii.pill, paddingHorizontal: 16, paddingVertical: 8 },
  emptyChat: { alignItems: 'center', paddingTop: 96, paddingHorizontal: 40, gap: 8 },
  emptyOrb: { marginBottom: 6 },
  emptyChatTitle: { fontSize: 15.5, fontWeight: '600' },
  emptyChatBody: { fontSize: 13, textAlign: 'center', lineHeight: 20 },
});
