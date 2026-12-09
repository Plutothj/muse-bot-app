import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { BlurTargetView } from 'expo-blur';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { Redirect, router, useNavigation } from 'expo-router';
import { AnimatePresence, MotiView } from 'moti';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useKeyboardHandler, useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { runOnJS, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActivitySheet } from '@/src/components/ActivitySheet';
import { MessageActionProvider } from '@/src/components/chat/MessageActionSheet';
import { useSheetBus } from '@/src/components/sheets/sheetBus';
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
} from '@/src/components/chat/composer/MultiFunctionalComposer';
import { useComposerBlurTarget } from '@/src/components/chat/composer/ComposerUi';
import { MuseHeader } from '@/src/components/MuseHeader';
import { MuseBall } from '@/src/components/museBall/MuseBall';
import { extractEmotionTag } from '@/src/services/agentStatus';
import { readClipboardSignal } from '@/src/services/context/SensorHub';
import { clearDraft, loadDraft, saveDraft } from '@/src/services/composerDraft';
import { useMessagesQuery } from '@/src/api/queries';
import { isAuthError } from '@/src/api/http';
import { uploadAttachment } from '@/src/api/upload';
import { useMuseChat } from '@/src/services/useMuseChat';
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
    Alert.alert('系统定位开关已关闭', '请先打开手机「位置信息」总开关后重试。', [
      { text: '取消', style: 'cancel' },
      { text: '去打开', onPress: () => void openLocationSourceSettings() },
    ]);
    return [];
  }
  const position = await getBestAvailablePosition({ forceFresh: true });
  if (!position) {
    Alert.alert('暂时取不到位置', '请在「设置 → 情境感知」检查定位状态，或到窗边重试。');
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
  /** Quoted message for the "引用回复" chip in the composer. */
  const [quoteReply, setQuoteReply] = useState<{
    messageId: string;
    role: 'user' | 'agent';
    previewText: string;
  } | null>(null);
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
  const listRef = useRef<FlashListRef<TranscriptItem> | null>(null);
  const isAtBottomRef = useRef(true);
  const lastLengthRef = useRef('');
  const activityRef = useRef<any>(null);

  const { messages, sendMessage, status: chatStatus, error, clearError, stop } = useMuseChat(activeThreadId);
  const isStreaming = chatStatus === 'streaming' || chatStatus === 'submitted';
  const agentStatus = useMuseStore((s) => s.status);
  const feed = useMuseStore((s) => s.feed);
  const removeMessage = useMuseStore((s) => s.removeMessage);
  const consumePendingSend = useMuseStore((s) => s.consumePendingSend);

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
      const text = (row.parts ?? [])
        .filter(
          (part): part is { type: 'text'; text: string } =>
            Boolean(part) &&
            typeof part === 'object' &&
            (part as { type?: string }).type === 'text' &&
            typeof (part as { text?: unknown }).text === 'string',
        )
        .map((part) => part.text)
        .join('');
      const role = row.role === 'user' ? 'user' : row.role === 'assistant' ? 'agent' : 'system';
      const cleaned = role === 'agent' ? extractEmotionTag(text).cleaned.trim() : text.trim();
      if (!cleaned) continue;
      mapped.push({
        id: row.id,
        threadId: activeThreadId,
        role,
        kind: 'text',
        content: cleaned,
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

  // Switching threads must reset the scroll anchor so we don't inherit the
  // previous conversation's "at bottom" state. Drafts are swapped in the same
  // pass: text typed in one thread must not leak into another.
  useEffect(() => {
    isAtBottomRef.current = true;
    lastLengthRef.current = '';
    setShowJumpPill(false);
    setInput(loadDraft(activeThreadId));
    setQuoteReply(null);
    requestAnimationFrame(() => listRef.current?.scrollToEnd?.({ animated: false }));
  }, [activeThreadId]);

  const scrollToBottom = useCallback((animated = true) => {
    listRef.current?.scrollToEnd?.({ animated });
    isAtBottomRef.current = true;
    setShowJumpPill(false);
  }, []);

  /**
   * Keyboard layout.
   *
   * `KeyboardStickyView` only translates the composer upward — it does not move
   * the list above it, so the composer slid over the last messages and the list
   * stayed hidden behind the keyboard. Wrapping the list in
   * `KeyboardAvoidingView` on top of that double-shifted the composer and pushed
   * it off screen.
   *
   * Instead the keyboard's height becomes real layout space at the bottom: a
   * spacer that grows in step with the IME pushes the list (and the composer
   * below it) up together, so the header stays put and content is never covered.
   */
  const { height: keyboardHeight } = useReanimatedKeyboardAnimation();
  // The spacer also has to cover the bottom safe-area inset while the keyboard
  // is closed, otherwise the composer floats above the home indicator.
  const bottomInset = Math.max(insets.bottom, ComposerMetrics.bottomGap);
  const keyboardSpacerStyle = useAnimatedStyle(() => ({
    height: Math.max(Math.abs(keyboardHeight.value), bottomInset),
  }));

  /** Keeps the transcript pinned to the newest bubble when the IME opens. */
  const pinToBottomOnKeyboardOpen = useCallback(() => {
    if (!isAtBottomRef.current) return;
    requestAnimationFrame(() => listRef.current?.scrollToEnd?.({ animated: true }));
  }, []);

  useKeyboardHandler(
    {
      onStart: (event) => {
        'worklet';
        if (event.height > 0) runOnJS(pinToBottomOnKeyboardOpen)();
      },
    },
    [pinToBottomOnKeyboardOpen],
  );

  const lastItem = items[items.length - 1];
  const lastItemKey = `${items.length}:${lastItem?.id ?? ''}:${
    lastItem && 'text' in lastItem ? lastItem.text?.length ?? 0 : 0
  }`;
  useEffect(() => {
    if (items.length === 0) return;
    if (lastItemKey === lastLengthRef.current) return;
    lastLengthRef.current = lastItemKey;

    if (isAtBottomRef.current) {
      // FlashList v2 `maintainVisibleContentPosition` keeps the viewport pinned
      // during streaming; only issue an explicit scroll when new items land on
      // web or when a brand-new message row is appended.
      if (Platform.OS === 'web') {
        requestAnimationFrame(() => scrollToBottom(false));
      }
    } else {
      setShowJumpPill(true);
    }
  }, [items.length, lastItemKey, scrollToBottom]);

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
  }) {
    const value = payload.text.trim();
    const files = payload.attachments ?? [];
    if (!value && files.length === 0) return;

    // Quote is consumed by this send, so the chip clears like any other input.
    const quoted = quoteReply;
    setInput('');
    setAttachments([]);
    setQuoteReply(null);
    clearDraft(activeThreadId);
    isAtBottomRef.current = true;

    // Shared screenshots carry a local OCR sidecar. In `text` mode the image is
    // not uploaded at all — the compact text goes instead; `image` mode uploads
    // the original for multimodal understanding. Picker/camera images have no
    // route and always upload.
    const textRoute = files.filter(
      (file) => file.kind === 'image' && file.ocrRoute === 'text' && file.ocrText?.trim(),
    );
    const textRouteIds = new Set(textRoute.map((file) => file.id));
    const uploadFiles = files.filter((file) => !textRouteIds.has(file.id));

    // Kick the upload off first but keep the composer non-blocking: the bubble
    // lands immediately with the local URIs, and the request waits on the
    // upload so the agent receives real file ids.
    // Each upload reports its own byte progress; the composer repaints that
    // chip only, so a large photo does not re-render the whole sheet.
    const uploads = Promise.all(
      uploadFiles.map((file) =>
        uploadAttachment({
          uri: file.uri,
          name: file.name,
          kind: file.kind,
          onProgress: (percent) =>
            setAttachments((current) =>
              current.map((item) =>
                item.id === file.id ? { ...item, uploadProgress: percent } : item,
              ),
            ),
        }),
      ),
    ).then((results) => results.filter((item): item is NonNullable<typeof item> => item !== null));

    // One id for the optimistic bubble, the AI SDK user message, and the row
    // the server persists. The backend reuses this id, so `/v1/messages` and
    // the live turn merge by id instead of producing a second bubble.
    const clientMessageId = `user-${Date.now()}`;

    // Persist the user's line immediately: the queue must never block on the
    // agent, and the message has to survive a failed/offline request.
    addMessage({
      id: clientMessageId,
      threadId: activeThreadId,
      role: 'user',
      kind: 'text',
      content: value || files.map((file) => file.name).join('、'),
      createdAt: new Date().toISOString(),
      deliveryState: isStreaming ? 'queued' : 'sent',
      attachmentNames: files.map((file) => file.name),
      attachmentUris: files.filter((file) => file.kind === 'image').map((file) => file.uri),
    });

    // OCR text is available before the upload finishes, so it can also be kept
    // in the offline retry payload. Without this, an offline text-route share
    // would retry with the prompt alone and silently lose the recognized bill.
    const ocrBlock = textRoute
      .map((file) => `[本地识别：${file.name}]\n${file.ocrText?.trim() ?? ''}`)
      .join('\n\n');
    const quotedLine =
      quoted && quoted.messageId
        ? `> 引用「${quoted.previewText.replace(/\n+/g, ' ')}」\n`
        : '';
    const retryText = [quotedLine, value, ocrBlock].filter(Boolean).join('\n');

    try {
      const uploaded = await uploads;

      if (uploaded.length === 0 && uploadFiles.length > 0) {
        // Every upload failed. Still send the text so the turn is not lost, but
        // tell the user their files did not make it.
        setUploadError('附件上传失败，已仅发送文字');
      }

      const attachmentLines = uploaded
        // Images travel as file parts (vision input), not as a markdown link.
        // Non-image files still need the link so the agent can read them.
        .filter((file) => file.kind !== 'image')
        .map((file) => `[附件 ${file.name}](${file.url ?? file.fileId})`)
        .join('\n');
      // Uploaded images are sent as AI SDK file parts. The backend turns the
      // URL into an image part for the multimodal model; a text link alone would
      // never be seen as an image.
      const imageParts = uploaded
        .filter((file) => file.kind === 'image' && file.url)
        .map((file) => ({
          type: 'file' as const,
          mediaType: file.mimeType ?? 'image/jpeg',
          filename: file.name,
          url: file.url as string,
        }));
      // OCR text is inserted as a labelled block rather than pretending to be
      // the user's own words, so the model can tell transcription from intent.
      const base = [value, ocrBlock, attachmentLines].filter(Boolean).join('\n\n');
      const text = quotedLine ? `${quotedLine}\n${base}` : base;

      // The user answered by typing instead of tapping: any choice card still
      // pending in this thread is now stale, so it must not stay tappable.
      supersedePendingChoiceCards(activeThreadId);

      await sendMessage({
        id: clientMessageId,
        role: 'user',
        parts: [{ type: 'text', text }, ...imageParts],
      });
      // A delivered message leaves nothing queued under its id.
      void removeOutbox(`outbox-${clientMessageId}`).catch(() => undefined);
    } catch {
      // Offline or transport failure: keep the text in the outbox so it is
      // retried on reconnect instead of silently vanishing from the thread.
      void enqueueOutbox({
        threadId: activeThreadId,
        text: retryText,
        clientMessageId,
      }).catch((error) => console.warn('[chat] outbox enqueue failed', error));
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

  const getItemType = useCallback((item: TranscriptItem) => item.kind, []);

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
        title={threadTitle}
        showBadge={agentStatus.pendingApprovalCount > 0 || feed.some((item) => !item.isRead)}
        badgeColor={agentStatus.pendingApprovalCount > 0 ? palette.warning : palette.primary}
      />

      {/* Wrapping the transcript in BlurTargetView is what lets the composer's
          BlurView actually sample the scrolling content underneath it on
          Android. Without this ref expo-blur falls back to no blur.
          `box-none` keeps the wrapper from swallowing taps meant for cards. */}
      <BlurTargetView ref={blurTargetRef} style={styles.list} pointerEvents="box-none">
      {Platform.OS === 'web' ? (
        <ScrollView
          style={styles.list}
          contentContainerStyle={[styles.listContent, { paddingTop: headerClearance }]}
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
        <FlashList
          key={activeThreadId}
          ref={listRef}
          data={items}
          renderItem={renderItem}
          keyExtractor={(item) => item.id}
          getItemType={getItemType}
          ListEmptyComponent={emptyState}
          style={styles.list}
          contentContainerStyle={[styles.listContent, { paddingTop: headerClearance }]}
          showsVerticalScrollIndicator={false}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          maintainVisibleContentPosition={{
            autoscrollToBottomThreshold: 0.25,
            animateAutoScrollToBottom: false,
          }}
          onScroll={(event) => {
            const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
            const distance = contentSize.height - contentOffset.y - layoutMeasurement.height;
            isAtBottomRef.current = distance < BOTTOM_THRESHOLD;
            if (isAtBottomRef.current) setShowJumpPill(false);
          }}
        />
      )}
      </BlurTargetView>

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
                <Text style={{ color: palette.primary, fontSize: 12, fontWeight: '600' }}>配置访问令牌</Text>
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

      <AnimatePresence>
        {showJumpPill && (
          <MotiView
            from={{ opacity: 0, translateY: 12 }}
            animate={{ opacity: 1, translateY: 0 }}
            exit={{ opacity: 0, translateY: 12 }}
            transition={MotionPresets.springSmooth}
            // The composer is in normal flow now, so the pill only has to clear
            // the list's own bottom edge — the old +96 cleared a floating
            // composer that is no longer there.
            style={[styles.jumpWrap, { bottom: 16 }]}>
            <Pressable
              onPress={() => scrollToBottom()}
              style={[styles.jumpPill, { backgroundColor: palette.primary }]}>
              <Text style={{ color: palette.bubbleUserText, fontSize: 12, fontWeight: '600' }}>↓ 回到最新消息</Text>
            </Pressable>
          </MotiView>
        )}
      </AnimatePresence>

      {/* The composer now occupies real layout space below the list, so there is
          nothing overlapping the last bubbles. The old bottom fade existed only
          to hide the hard clip where a floating composer covered them; keeping
          it would wash out the newest message for no reason. */}

      {/* The composer sits in normal flow, so the spacer below it is real layout
          height: as the IME opens, the list and composer are pushed up together
          instead of the composer floating over the messages. */}
      <MultiFunctionalComposer
          threadId={activeThreadId}
          value={input}
          onChangeText={(text) => {
            setInput(text);
            // Debounced implicitly by MMKV's synchronous write being cheap; a
            // draft is a single short string.
            saveDraft(activeThreadId, text);
          }}
          isAgentStreaming={isStreaming}
          attachments={attachments}
          quoteReply={quoteReply}
          mentioned={[]}
          onClearQuote={() => setQuoteReply(null)}
          onRemoveMention={() => {}}
          onAddAttachments={(next) => setAttachments((current) => [...current, ...next].slice(0, 6))}
          onRemoveAttachment={(id) => setAttachments((current) => current.filter((item) => item.id !== id))}
          onSend={handleSend}
          onStopStreaming={() => {
            // Stop locally *and* kill the server run, otherwise the agent keeps
            // burning tokens after the UI looks idle.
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

      {/* Real layout space matching the IME, so the composer sits directly on
          the keyboard and the list above it is pushed up rather than covered. */}
      <Animated.View style={keyboardSpacerStyle} />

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
  // Extra bottom padding so the last bubble can scroll clear of the floating
  // composer; the composer is absolutely positioned over the list.
  listContent: { paddingBottom: ComposerMetrics.listPaddingBottom },
  errorBar: { marginHorizontal: 16, marginBottom: 6, borderRadius: 10, padding: 8 },
  jumpWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  jumpPill: { borderRadius: FlatRadii.pill, paddingHorizontal: 16, paddingVertical: 8 },
  emptyChat: { alignItems: 'center', paddingTop: 96, paddingHorizontal: 40, gap: 8 },
  emptyOrb: { marginBottom: 6 },
  emptyChatTitle: { fontSize: 15.5, fontWeight: '600' },
  emptyChatBody: { fontSize: 13, textAlign: 'center', lineHeight: 20 },
});
