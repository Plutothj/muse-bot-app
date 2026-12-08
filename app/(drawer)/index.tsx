import { LegendList } from '@legendapp/list/react-native';
import { Redirect, router, useNavigation } from 'expo-router';
import { AnimatePresence, MotiView } from 'moti';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { KeyboardStickyView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActivitySheet } from '@/src/components/ActivitySheet';
import { SideChatSheet } from '@/src/components/SideChatSheet';
import {
  buildTranscript,
  TranscriptRow,
  type TranscriptItem,
} from '@/src/components/chat/Transcript';
import { MultiFunctionalComposer, type ComposerAttachment } from '@/src/components/chat/composer/MultiFunctionalComposer';
import { MuseHeader } from '@/src/components/MuseHeader';
import { useMuseChat } from '@/src/services/useMuseChat';
import { useMuseStore } from '@/src/store/useMuseStore';
import { loadOnboarding } from '@/src/store/useOnboardingStore';
import { FlatRadii, useFlatPalette } from '@/src/theme/flat';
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
  const navigation = useNavigation<any>();
  const { hasCompletedOnboarding } = loadOnboarding();
  const insets = useSafeAreaInsets();
  const history = useMuseStore((s) => s.messages);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [showJumpPill, setShowJumpPill] = useState(false);
  const listRef = useRef<any>(null);
  const isAtBottomRef = useRef(true);
  const lastLengthRef = useRef(0);
  const activityRef = useRef<any>(null);
  const sideChatRef = useRef<any>(null);

  const { messages, sendMessage, status: chatStatus, error, stop } = useMuseChat();
  const isStreaming = chatStatus === 'streaming' || chatStatus === 'submitted';
  const agentStatus = useMuseStore((s) => s.status);
  const feed = useMuseStore((s) => s.feed);

  const liveMessages = useMemo(() => messages.filter((message) => message.role !== 'system'), [messages]);
  const items = useMemo(() => buildTranscript(history, liveMessages), [history, liveMessages]);

  const scrollToBottom = useCallback((animated = true) => {
    listRef.current?.scrollToEnd?.({ animated });
    isAtBottomRef.current = true;
    setShowJumpPill(false);
  }, []);

  const lastItem = items[items.length - 1];
  useEffect(() => {
    const length = lastItem && 'text' in lastItem ? lastItem.text?.length ?? 0 : 0;
    if (length === lastLengthRef.current) return;
    lastLengthRef.current = length;

    if (isAtBottomRef.current) {
      requestAnimationFrame(() => scrollToBottom(false));
    } else {
      setShowJumpPill(true);
    }
  }, [items, lastItem, scrollToBottom]);

  async function handleSend({ text }: { text: string }) {
    const value = text.trim();
    if (!value) return;
    setInput('');
    setAttachments([]);
    isAtBottomRef.current = true;
    await sendMessage({ text: value });
  }

  const renderItem = useCallback(
    ({ item, index }: { item: TranscriptItem; index: number }) => (
      <MotiView
        from={{ opacity: 0, translateY: 10, scale: 0.98 }}
        animate={{ opacity: 1, translateY: 0, scale: 1 }}
        transition={MotionPresets.springSmooth}>
        <TranscriptRow item={item} palette={palette} />
      </MotiView>
    ),
    [items, palette],
  );

  if (!hasCompletedOnboarding) {
    return <Redirect href="/(onboarding)/welcome" />;
  }

  return (
    <View style={styles.container}>
      <MuseHeader
        onActivityPress={() => activityRef.current?.present()}
        onDrawerPress={() => navigation.openDrawer()}
        showBadge={agentStatus.pendingApprovalCount > 0 || feed.some((item) => !item.isRead)}
        badgeColor={agentStatus.pendingApprovalCount > 0 ? palette.warning : palette.primary}
      />

      {Platform.OS === 'web' ? (
        <ScrollView
          style={styles.list}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          onScroll={(event) => {
            const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
            const distance = contentSize.height - contentOffset.y - layoutMeasurement.height;
            isAtBottomRef.current = distance < BOTTOM_THRESHOLD;
            if (isAtBottomRef.current) setShowJumpPill(false);
          }}
          scrollEventThrottle={16}>
          {items.map((item, index) => (
            <View key={item.id}>{renderItem({ item, index })}</View>
          ))}
        </ScrollView>
      ) : (
        <LegendList
          ref={listRef}
          data={items}
          renderItem={renderItem}
          keyExtractor={(item) => item.id}
          estimatedItemSize={72}
          style={styles.list}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          onScroll={(event) => {
            const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
            const distance = contentSize.height - contentOffset.y - layoutMeasurement.height;
            isAtBottomRef.current = distance < BOTTOM_THRESHOLD;
            if (isAtBottomRef.current) setShowJumpPill(false);
          }}
        />
      )}

      {error ? (
        <View style={[styles.errorBar, { backgroundColor: palette.surfaceAlt }]}>
          <Text style={{ color: palette.danger, fontSize: 12 }}>{error.message}</Text>
        </View>
      ) : null}

      <AnimatePresence>
        {showJumpPill && (
          <MotiView
            from={{ opacity: 0, translateY: 12 }}
            animate={{ opacity: 1, translateY: 0 }}
            exit={{ opacity: 0, translateY: 12 }}
            transition={MotionPresets.springSmooth}
            style={[styles.jumpWrap, { bottom: Math.max(insets.bottom, 12) + 96 }]}>
            <Pressable
              onPress={() => scrollToBottom()}
              style={[styles.jumpPill, { backgroundColor: palette.primary }]}>
              <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '600' }}>↓ 回到最新消息</Text>
            </Pressable>
          </MotiView>
        )}
      </AnimatePresence>

      <KeyboardStickyView style={{ paddingBottom: Math.max(insets.bottom, 12) }}>
        <MultiFunctionalComposer
          threadId="main"
          value={input}
          onChangeText={setInput}
          isAgentStreaming={isStreaming}
          attachments={attachments}
          quoteReply={null}
          mentioned={[]}
          onClearQuote={() => {}}
          onRemoveMention={() => {}}
          onAddAttachments={(next) => setAttachments((current) => [...current, ...next].slice(0, 6))}
          onRemoveAttachment={(id) => setAttachments((current) => current.filter((item) => item.id !== id))}
          onSend={handleSend}
          onStopStreaming={stop}
          onOpenRealtimeVoice={() => router.push('/voice' as never)}
          onPickImage={pickImages}
          onPickFile={pickFiles}
        />
      </KeyboardStickyView>

      <ActivitySheet ref={activityRef} />
      <SideChatSheet ref={sideChatRef} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  list: { flex: 1 },
  listContent: { paddingTop: 12, paddingBottom: 16 },  errorBar: { marginHorizontal: 16, marginBottom: 6, borderRadius: 10, padding: 8 },
  jumpWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  jumpPill: { borderRadius: FlatRadii.pill, paddingHorizontal: 16, paddingVertical: 8 },
});
