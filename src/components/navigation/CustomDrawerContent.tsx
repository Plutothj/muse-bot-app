import { DrawerContentScrollView } from '@react-navigation/drawer';
import * as Haptics from 'expo-haptics';
import { router, usePathname } from 'expo-router';
import {
  Layers,
  MessageCircle,
  Newspaper,
  Pin,
  Search,
  Settings,
  Sparkles,
  SquarePen,
  Target,
  Workflow,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { apiFetch } from '@/src/api/http';
import { FlatRadii, useFlatPalette, type FlatColorScheme } from '@/src/theme/flat';
import { useMuseStore } from '@/src/store/useMuseStore';
import { useContextStore } from '@/src/store/useContextStore';

type SearchHit = {
  kind: 'message' | 'idea' | 'goal' | 'feed' | 'artifact' | 'thread';
  id: string;
  title: string;
  snippet?: string;
  route: string;
  updatedAt: string;
};

const SEARCH_KIND_LABELS: Record<SearchHit['kind'], string> = {
  message: '消息',
  idea: '想法',
  goal: '目标',
  feed: '简报',
  artifact: '资产',
  thread: '对话',
};

const NAV_ITEMS = [
  { name: 'index', label: '主对话', Icon: MessageCircle },
  { name: 'ideas', label: '想法', Icon: Sparkles },
  { name: 'goals', label: '目标', Icon: Target },
  { name: 'workflows', label: '自动化', Icon: Workflow },
  { name: 'feed', label: '简报', Icon: Newspaper },
  { name: 'library', label: '资产库', Icon: Layers },
] as const;

function NavRow({
  label,
  Icon,
  active,
  badge,
  badgeColor,
  palette,
  onPress,
}: {
  label: string;
  Icon: typeof MessageCircle;
  active: boolean;
  badge?: string;
  badgeColor?: string;
  palette: FlatColorScheme;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress();
      }}
      style={[styles.navRow, active && { backgroundColor: palette.primarySoft }]}>
      <Icon size={18} color={active ? palette.primary : palette.textSecondary} strokeWidth={1.85} />
      <Text
        style={[
          styles.navLabel,
          { color: active ? palette.primary : palette.text, fontWeight: active ? '600' : '400' },
        ]}>
        {label}
      </Text>
      {badge ? (
        <View style={[styles.navBadge, { backgroundColor: badgeColor ?? palette.primary }]}>
          <Text style={styles.navBadgeText}>{badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

export function CustomDrawerContent(props: any) {
  const palette = useFlatPalette();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const status = useMuseStore((s) => s.status);
  const ideas = useMuseStore((s) => s.ideas);
  const feed = useMuseStore((s) => s.feed);
  const goals = useMuseStore((s) => s.goals);
  const sideChats = useMuseStore((s) => s.sideChats);
  const activeThreadId = useMuseStore((s) => s.activeThreadId);
  const setActiveThread = useMuseStore((s) => s.setActiveThread);
  const addSideChat = useMuseStore((s) => s.addSideChat);
  const renameSideChat = useMuseStore((s) => s.renameSideChat);
  const pinSideChat = useMuseStore((s) => s.pinSideChat);
  const removeSideChat = useMuseStore((s) => s.removeSideChat);
  const hiddenMode = useContextStore((s) => s.settings.hiddenMode);

  const [query, setQuery] = useState('');
  /** Inline rename state; null when no row is being edited. */
  const [renaming, setRenaming] = useState<{ id: string; draft: string } | null>(null);

  const unreadFeed = feed.filter((edition) => !edition.isRead).length;
  const runningGoal = goals.find((goal) => goal.status === 'active');
  const activeIndex = NAV_ITEMS.findIndex((item) =>
    item.name === 'index' ? pathname === '/' : pathname === `/${item.name}`,
  );

  const close = () => props.navigation?.closeDrawer?.();

  // Cross-space search hits the backend; titles are also matched locally so
  // the list responds instantly while the request is in flight.
  const trimmedQuery = query.trim();
  const visibleChats = sideChats.filter((chat) =>
    chat.title.toLowerCase().includes(trimmedQuery.toLowerCase()),
  );

  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (trimmedQuery.length < 1) {
      setHits([]);
      return;
    }
    let cancelled = false;
    setSearching(true);
    // Debounce: a keystroke per 300ms is plenty for a local backend.
    const timer = setTimeout(() => {
      void apiFetch<{ items?: SearchHit[] }>(`/v1/search?q=${encodeURIComponent(trimmedQuery)}`)
        .then((payload) => {
          if (!cancelled) setHits(payload.items ?? []);
        })
        .catch(() => {
          if (!cancelled) setHits([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [trimmedQuery]);

  function go(name: string) {
    router.navigate((name === 'index' ? '/' : `/${name}`) as never);
    close();
  }

  function openThread(id: string) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setActiveThread(id);
    go('index');
  }

  function createSideChat() {
    const id = `side-${Date.now()}`;
    addSideChat({
      id,
      title: '新的侧边对话',
      state: 'idle',
      createdAt: new Date().toISOString(),
    });
    openThread(id);
  }

  function showThreadMenu(id: string, title: string) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const pinned = sideChats.find((chat) => chat.id === id)?.pinned ?? false;
    Alert.alert(title, '管理这个侧边对话', [
      {
        // Alert.prompt only exists on iOS, so rename happens inline in the list:
        // the row turns into a TextInput and commits on submit/blur.
        text: '重命名',
        onPress: () => {
          setRenaming({ id, draft: title });
          setQuery('');
        },
      },
      {
        text: pinned ? '取消置顶' : '置顶',
        onPress: () => pinSideChat(id, !pinned),
      },
      { text: '删除', style: 'destructive', onPress: () => removeSideChat(id) },
      { text: '取消', style: 'cancel' },
    ]);
  }

  function commitRename() {
    if (!renaming) return;
    const next = renaming.draft.trim();
    if (next) renameSideChat(renaming.id, next);
    setRenaming(null);
  }

  return (
    <View style={[styles.drawer, { backgroundColor: palette.surfaceAlt, paddingTop: insets.top }]}>
      <DrawerContentScrollView {...props} contentContainerStyle={styles.drawerScroll}>
        {/* 1. Search + new side chat */}
        <View style={styles.searchRow}>
          <View style={[styles.search, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Search size={15} color={palette.textTertiary} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="搜索对话与资产…"
              placeholderTextColor={palette.textTertiary}
              style={[styles.searchInput, { color: palette.text }]}
            />
          </View>
          <Pressable onPress={createSideChat} style={[styles.newButton, { backgroundColor: palette.primarySoft }]}>
            <SquarePen size={17} color={palette.primary} />
          </Pressable>
        </View>

        {/* 2. Core spaces (former bottom tabs) */}
        <View style={styles.navGroup}>
          {NAV_ITEMS.map(({ name, label, Icon }, index) => {
            const active = activeIndex === index && activeThreadId === 'main';
            const badge =
              name === 'index'
                ? status.pendingApprovalCount > 0
                  ? String(status.pendingApprovalCount)
                  : undefined
                : name === 'ideas'
                  ? ideas.length > 0
                    ? String(ideas.length)
                    : undefined
                  : name === 'feed'
                    ? unreadFeed > 0
                      ? '●'
                      : undefined
                    : name === 'goals'
                      ? runningGoal
                        ? `${runningGoal.progress}%`
                        : undefined
                      : undefined;
            const badgeColor =
              name === 'index' && status.pendingApprovalCount > 0 ? palette.warning : palette.primary;
            return (
              <NavRow
                key={name}
                label={label}
                Icon={Icon}
                active={active}
                badge={badge}
                badgeColor={badgeColor}
                palette={palette}
                onPress={() => go(name)}
              />
            );
          })}
        </View>

        {/* 2.5 Cross-space search results */}
        {trimmedQuery.length > 0 ? (
          <>
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: palette.textTertiary }]}>
                搜索「{trimmedQuery}」
              </Text>
            </View>
            {hits.length === 0 ? (
              <Text
                style={{
                  color: palette.textTertiary,
                  fontSize: 12,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                }}>
                {searching ? '搜索中…' : '没有找到相关内容'}
              </Text>
            ) : (
              hits.map((hit) => (
                <Pressable
                  key={`${hit.kind}-${hit.id}`}
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    router.navigate(hit.route as never);
                    close();
                  }}
                  style={[styles.threadRow, { alignItems: 'flex-start' }]}>
                  <View style={[styles.searchKind, { backgroundColor: palette.primarySoft }]}>
                    <Text style={{ color: palette.primary, fontSize: 9.5, fontWeight: '700' }}>
                      {SEARCH_KIND_LABELS[hit.kind]}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={{ color: palette.textSecondary, fontSize: 13 }}>
                      {hit.title}
                    </Text>
                    {hit.snippet ? (
                      <Text
                        numberOfLines={1}
                        style={{ color: palette.textTertiary, fontSize: 11, marginTop: 1 }}>
                        {hit.snippet}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
              ))
            )}
          </>
        ) : null}

        {/* 3. Side chats */}
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: palette.textTertiary }]}>侧边对话</Text>
        </View>
        <ScrollView style={styles.sideList} showsVerticalScrollIndicator={false}>
          {visibleChats.length === 0 ? (
            <Text style={{ color: palette.textTertiary, fontSize: 12, paddingHorizontal: 12, paddingVertical: 8 }}>
              {query ? '没有匹配的对话' : '还没有侧边对话'}
            </Text>
          ) : (
            visibleChats.map((chat) => {
              const active = activeThreadId === chat.id;
              return (
                <Pressable
                  key={chat.id}
                  onPress={() => openThread(chat.id)}
                  onLongPress={() => showThreadMenu(chat.id, chat.title)}
                  style={[styles.threadRow, active && { backgroundColor: palette.primarySoft }]}>
                  {chat.state !== 'idle' ? (
                    <View
                      style={[
                        styles.threadDot,
                        {
                          backgroundColor: chat.state === 'waiting' ? palette.warning : palette.success,
                        },
                      ]}
                    />
                  ) : (
                    <View style={styles.threadDotSpacer} />
                  )}
                  {renaming?.id === chat.id ? (
                    <TextInput
                      value={renaming.draft}
                      onChangeText={(draft) => setRenaming({ id: chat.id, draft })}
                      autoFocus
                      onSubmitEditing={commitRename}
                      onBlur={commitRename}
                      returnKeyType="done"
                      style={{
                        color: palette.text,
                        fontSize: 13.5,
                        flex: 1,
                        paddingVertical: 2,
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: palette.primary,
                      }}
                    />
                  ) : (
                    <>
                      <Text
                        numberOfLines={1}
                        style={{
                          color: active ? palette.primary : palette.textSecondary,
                          fontSize: 13.5,
                          flex: 1,
                        }}>
                        {chat.title}
                      </Text>
                      {chat.pinned ? <Pin size={11} color={palette.textTertiary} /> : null}
                    </>
                  )}
                </Pressable>
              );
            })
          )}
        </ScrollView>
      </DrawerContentScrollView>

      {/* 4. Bottom settings bar */}
      <View
        style={[
          styles.bottomBar,
          { borderTopColor: palette.border, paddingBottom: insets.bottom + 12 },
        ]}>
        <Pressable
          style={styles.settingsRow}
          onPress={() => {
            close();
            router.push('/settings' as never);
          }}>
          <View style={[styles.settingsAvatar, { backgroundColor: palette.primarySoft }]}>
            <Text style={{ color: palette.primary, fontSize: 12, fontWeight: '700' }}>M</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: palette.text, fontSize: 14, fontWeight: '500' }}>我的设置</Text>
            <Text style={{ color: palette.textTertiary, fontSize: 11 }}>
              {hiddenMode ? '隐身模式' : '感知守护中'}
            </Text>
          </View>
          <View
            style={[
              styles.statusDot,
              { backgroundColor: hiddenMode ? palette.textTertiary : palette.success },
            ]}
          />
          <Settings size={17} color={palette.textSecondary} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  drawer: { flex: 1 },
  drawerScroll: { paddingHorizontal: 12 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 10, paddingBottom: 14 },
  search: {
    flex: 1,
    height: 38,
    borderRadius: FlatRadii.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 12,
  },
  searchInput: { flex: 1, fontSize: 13.5, paddingVertical: 0 },
  newButton: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  navGroup: { gap: 2 },
  navRow: {
    height: 44,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 12,
  },
  navLabel: { fontSize: 14.5, flex: 1 },
  navBadge: {
    minWidth: 20,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  navBadgeText: { color: '#FFFFFF', fontSize: 10.5, fontWeight: '700' },
  sectionHeader: { paddingTop: 20, paddingBottom: 8, paddingHorizontal: 12 },
  sectionTitle: { fontSize: 11.5, fontWeight: '600', letterSpacing: 0.3 },
  sideList: { maxHeight: 240 },
  searchKind: {
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 2,
    marginTop: 1,
  },
  threadRow: {
    height: 38,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
  },
  threadDot: { width: 6, height: 6, borderRadius: 3 },
  threadDotSpacer: { width: 6 },
  bottomBar: { borderTopWidth: 1, paddingHorizontal: 12, paddingTop: 12 },
  settingsRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  settingsAvatar: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
});
