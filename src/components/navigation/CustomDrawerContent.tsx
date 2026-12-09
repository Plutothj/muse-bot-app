import { DrawerContentScrollView } from '@react-navigation/drawer';
import * as Haptics from 'expo-haptics';
import { router, usePathname } from 'expo-router';
import { X } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MuseBall } from '@/src/components/museBall/MuseBall';
import { IconButton, PrimaryButton, hairline, useSpecPalette } from '@/src/components/ui/spec';
import { displayNameOf, useMemoryFacts } from '@/src/hooks/useDisplayName';
import { loadOnboarding } from '@/src/store/useOnboardingStore';
import { useMuseStore } from '@/src/store/useMuseStore';
import { Radius } from '@/src/theme/tokens';

/**
 * Side drawer — exactly the prototype's shape:
 * Muse identity + one primary action, the five workspaces with live counts,
 * recent conversations, and a single settings row pinned to the bottom.
 *
 * No search field and no icon column: search lives in the chat surface, and the
 * prototype deliberately keeps this panel to text rows and one hairline.
 */

type NavItem = {
  route: string;
  label: string;
  count: 'unreadFeed' | 'goals' | 'workflows' | 'ideas' | 'none';
};

const NAV_ITEMS: NavItem[] = [
  { route: '/feed', label: '今日简报', count: 'unreadFeed' },
  { route: '/goals', label: '目标与习惯', count: 'goals' },
  { route: '/workflows', label: '自动化工作流', count: 'workflows' },
  { route: '/ideas', label: '灵感收集', count: 'ideas' },
  { route: '/library', label: '个人资料库', count: 'none' },
  { route: '/voice', label: '实时语音模式', count: 'none' },
];

export function CustomDrawerContent(props: any) {
  const palette = useSpecPalette();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();

  const status = useMuseStore((s) => s.status);
  const ideas = useMuseStore((s) => s.ideas);
  const feed = useMuseStore((s) => s.feed);
  const goals = useMuseStore((s) => s.goals);
  const workflows = useMuseStore((s) => s.workflows);
  const sideChats = useMuseStore((s) => s.sideChats);
  const setActiveThread = useMuseStore((s) => s.setActiveThread);
  const addSideChat = useMuseStore((s) => s.addSideChat);
  const renameSideChat = useMuseStore((s) => s.renameSideChat);
  const pinSideChat = useMuseStore((s) => s.pinSideChat);
  const removeSideChat = useMuseStore((s) => s.removeSideChat);

  const [renaming, setRenaming] = useState<{ id: string; draft: string } | null>(null);
  const facts = useMemoryFacts();
  const userName = displayNameOf(facts) ?? loadOnboarding().userName.trim();

  const counts = {
    unreadFeed: feed.filter((edition) => !edition.isRead).length,
    goals: goals.length,
    workflows: workflows.filter((workflow) => workflow.enabled).length,
    ideas: ideas.length,
    none: 0,
  } as const;

  const close = () => props.navigation?.closeDrawer?.();

  function go(route: string) {
    router.navigate(route as never);
    close();
  }

  function startChat() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const id = `side-${Date.now()}`;
    addSideChat({
      id,
      title: '新对话',
      state: 'idle',
      createdAt: new Date().toISOString(),
    });
    setActiveThread(id);
    go('/');
  }

  function openThread(id: string) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setActiveThread(id);
    go('/');
  }

  function showThreadMenu(id: string, title: string) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const pinned = sideChats.find((chat) => chat.id === id)?.pinned ?? false;
    Alert.alert(title, '管理这条对话', [
      {
        text: '重命名',
        onPress: () => setRenaming({ id, draft: title }),
      },
      { text: pinned ? '取消置顶' : '置顶', onPress: () => pinSideChat(id, !pinned) },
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

  const online = status.state === 'idle';
  const statusText = online
    ? '在线 · 已连接手机'
    : status.state === 'waiting_approval'
      ? '等待你的批准'
      : status.statusText;

  return (
    <View style={[styles.drawer, { backgroundColor: palette.bgCanvas }]}>
      <DrawerContentScrollView
        {...props}
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}>
        {/* Identity */}
        <View style={styles.identityRow}>
          <View style={styles.identityLeft}>
            <MuseBall emotion="02" size={26} interactive={false} />
            <View style={{ minWidth: 0 }}>
              <Text style={{ fontSize: 16, fontWeight: '700', color: palette.textPrimary }}>Muse</Text>
              <View style={styles.statusRow}>
                <View
                  style={[
                    styles.statusDot,
                    { backgroundColor: online ? palette.statusRunning : palette.statusWarning },
                  ]}
                />
                <Text numberOfLines={1} style={{ fontSize: 12.5, color: online ? palette.statusRunning : palette.statusWarning }}>
                  {statusText}
                </Text>
              </View>
            </View>
          </View>
          <IconButton onPress={close} accessibilityLabel="关闭抽屉">
            <X size={19} color={palette.textSecondary} />
          </IconButton>
        </View>

        <PrimaryButton
          testID="drawer-new-chat"
          label="发起新对话"
          onPress={startChat}
          style={{ marginBottom: 16 }}
        />

        {/* Workspaces */}
        <View style={styles.navGroup}>
          {NAV_ITEMS.map((item) => {
            const active = pathname === item.route;
            const count = counts[item.count];
            return (
              <Pressable
                key={item.route}
                testID={`drawer-nav-${item.route.replace('/', '')}`}
                accessibilityRole="button"
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  go(item.route);
                }}
                style={[
                  styles.navRow,
                  active && { backgroundColor: palette.accentSoft },
                ]}>
                <Text
                  style={{
                    flex: 1,
                    fontSize: 14.5,
                    fontWeight: active ? '600' : '500',
                    color: active ? palette.accentPrimary : palette.textPrimary,
                  }}>
                  {item.label}
                </Text>
                {item.count !== 'none' ? (
                  <Text
                    style={{
                      fontSize: 13,
                      fontWeight: '500',
                      color: active ? palette.accentPrimary : palette.textSecondary,
                    }}>
                    {count}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>

        {/* Recent conversations */}
        <View style={[styles.recentHeader, { borderTopColor: palette.borderSubtle }]}>
          <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textSecondary }}>最近对话</Text>
        </View>
        <ScrollView style={styles.recentList} showsVerticalScrollIndicator={false}>
          {sideChats.length === 0 ? (
            <Text style={{ fontSize: 13, color: palette.textTertiary, paddingVertical: 8, paddingHorizontal: 10 }}>
              还没有最近对话
            </Text>
          ) : (
            sideChats.map((chat) => {
              return (
                <Pressable
                  key={chat.id}
                  onPress={() => openThread(chat.id)}
                  onLongPress={() => showThreadMenu(chat.id, chat.title)}
                  style={styles.threadRow}>
                  {renaming?.id === chat.id ? (
                    <TextInput
                      value={renaming.draft}
                      onChangeText={(draft) => setRenaming({ id: chat.id, draft })}
                      autoFocus
                      onSubmitEditing={commitRename}
                      onBlur={commitRename}
                      returnKeyType="done"
                      style={{
                        flex: 1,
                        color: palette.textPrimary,
                        fontSize: 13.5,
                        paddingVertical: 2,
                        borderBottomWidth: hairline,
                        borderBottomColor: palette.accentPrimary,
                      }}
                    />
                  ) : (
                    <Text
                      numberOfLines={1}
                      style={{
                        flex: 1,
                        fontSize: 13.5,
                        color: palette.textPrimary,
                      }}>
                      {chat.title}
                    </Text>
                  )}
                  {chat.pinned ? (
                    <Text style={{ fontSize: 11, color: palette.textTertiary }}>置顶</Text>
                  ) : null}
                </Pressable>
              );
            })
          )}
        </ScrollView>
      </DrawerContentScrollView>

      {/* Settings */}
      <Pressable
        testID="drawer-nav-settings"
        onPress={() => {
          close();
          router.push('/settings' as never);
        }}
        style={[
          styles.settingsRow,
          { borderTopColor: palette.borderSubtle, paddingBottom: insets.bottom + 12 },
        ]}>
        <View style={[styles.avatar, { backgroundColor: palette.accentSoft }]}>
          <Text style={{ color: palette.accentPrimary, fontSize: 13, fontWeight: '700' }}>
            {userName ? userName.charAt(0) : '我'}
          </Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: 14, fontWeight: '600', color: palette.textPrimary }}>
            {userName || '我的设置'}
          </Text>
          <Text style={{ fontSize: 12, color: palette.textSecondary }}>设置与隐私</Text>
        </View>
        <Text style={{ fontSize: 13, fontWeight: '600', color: palette.accentPrimary }}>管理</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  drawer: { flex: 1 },
  scroll: { paddingHorizontal: 16, paddingBottom: 8 },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    marginBottom: 16,
  },
  identityLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 1 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  navGroup: { gap: 2 },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: Radius.sm + 2,
  },
  recentHeader: {
    marginTop: 18,
    paddingTop: 14,
    borderTopWidth: hairline,
    paddingHorizontal: 4,
    paddingBottom: 6,
  },
  recentList: { maxHeight: 220 },
  threadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: Radius.sm,
  },
  settingsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: hairline,
  },
  avatar: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
});
