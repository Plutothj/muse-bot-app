import { DrawerContentScrollView } from '@react-navigation/drawer';
import { router, usePathname } from 'expo-router';
import {
  Layers,
  MessageCircle,
  Newspaper,
  Sparkles,
  SquarePen,
  Target,
  Search,
  Settings,
} from 'lucide-react-native';
import { MotiView } from 'moti';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useFlatPalette, FlatRadii, type FlatColorScheme } from '@/src/theme/flat';
import { MotionPresets } from '@/src/theme/motion';
import { useMuseStore } from '@/src/store/useMuseStore';
import { useContextStore } from '@/src/store/useContextStore';

const NAV_ITEMS = [
  { name: 'index', label: '主对话', Icon: MessageCircle },
  { name: 'ideas', label: '想法', Icon: Sparkles },
  { name: 'goals', label: '目标', Icon: Target },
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
      onPress={onPress}
      style={[
        styles.navRow,
        active && { backgroundColor: palette.primarySoft },
      ]}>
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
  const activeThreadId = useMuseStore((s) => s.activeThreadId);
  const setActiveThread = useMuseStore((s) => s.setActiveThread);
  const hiddenMode = useContextStore((s) => s.settings.hiddenMode);

  const unreadFeed = feed.filter((edition) => !edition.isRead).length;
  const runningGoal = goals.find((goal) => goal.status === 'active');
  const activeIndex = NAV_ITEMS.findIndex((item) =>
    item.name === 'index' ? pathname === '/' : pathname === `/${item.name}`,
  );

  const close = () => props.navigation?.closeDrawer?.();

  function go(name: string) {
    router.navigate((name === 'index' ? '/' : `/${name}`) as never);
    close();
  }

  return (
    <View style={[styles.drawer, { backgroundColor: palette.surfaceAlt, paddingTop: insets.top }]}>
      <DrawerContentScrollView {...props} contentContainerStyle={styles.drawerScroll}>
        {/* 1. Search + new side chat */}
        <View style={styles.searchRow}>
          <View style={[styles.search, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Search size={15} color={palette.textTertiary} />
            <TextInput
              placeholder="搜索对话与资产…"
              placeholderTextColor={palette.textTertiary}
              style={[styles.searchInput, { color: palette.text }]}
            />
          </View>
          <Pressable
            onPress={() => {
              const id = `side-${Date.now()}`;
              setActiveThread(id);
              go('index');
            }}
            style={[styles.newButton, { backgroundColor: palette.primarySoft }]}>
            <SquarePen size={17} color={palette.primary} />
          </Pressable>
        </View>

        {/* 2. Core spaces (former bottom tabs) */}
        <View style={styles.navGroup}>
          {NAV_ITEMS.map(({ name, label, Icon }, index) => {
            const active = activeIndex === index;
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
              name === 'index' && status.pendingApprovalCount > 0
                ? palette.warning
                : palette.primary;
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

        {/* 3. Side chats */}
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: palette.textTertiary }]}>侧边对话</Text>
        </View>
        <ScrollView style={styles.sideList} showsVerticalScrollIndicator={false}>
          {[
            { id: 'side-trip', title: '东京 5 日赏樱行程', state: 'running' },
            { id: 'side-audit', title: '12 月订阅与账单审计', state: 'waiting' },
            { id: 'side-run', title: '半马训练配速复盘', state: 'idle' },
          ].map((thread) => {
            const active = activeThreadId === thread.id;
            return (
              <Pressable
                key={thread.id}
                onPress={() => {
                  setActiveThread(thread.id);
                  go('index');
                }}
                style={[
                  styles.threadRow,
                  active && { backgroundColor: palette.primarySoft },
                ]}>
                {thread.state !== 'idle' ? (
                  <View
                    style={[
                      styles.threadDot,
                      {
                        backgroundColor:
                          thread.state === 'waiting' ? palette.warning : palette.success,
                      },
                    ]}
                  />
                ) : (
                  <View style={styles.threadDotSpacer} />
                )}
                <Text
                  numberOfLines={1}
                  style={{
                    color: active ? palette.primary : palette.textSecondary,
                    fontSize: 13.5,
                    flex: 1,
                  }}>
                  {thread.title}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </DrawerContentScrollView>

      {/* 4. Bottom settings bar */}
      <MotiView
        animate={{ opacity: 1 }}
        transition={MotionPresets.springSmooth}
        style={[styles.bottomBar, { borderTopColor: palette.border, paddingBottom: insets.bottom + 12 }]}>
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
      </MotiView>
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
  navBadge: { minWidth: 20, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  navBadgeText: { color: '#FFFFFF', fontSize: 10.5, fontWeight: '700' },
  sectionHeader: { paddingTop: 20, paddingBottom: 8, paddingHorizontal: 12 },
  sectionTitle: { fontSize: 11.5, fontWeight: '600', letterSpacing: 0.3 },
  sideList: { maxHeight: 240 },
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
