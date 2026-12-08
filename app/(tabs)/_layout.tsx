import { BlurView } from 'expo-blur';
import { Tabs } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Lightbulb, Library, MessageCircle, Newspaper, Target } from 'lucide-react-native';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import { Colors, Radius, Spacing, Typography } from '@/src/theme/tokens';
import { useMuseStore } from '@/src/store/useMuseStore';

const tabs = [
  { name: 'chat', label: '对话', Icon: MessageCircle },
  { name: 'ideas', label: '想法', Icon: Lightbulb },
  { name: 'goals', label: '目标', Icon: Target },
  { name: 'feed', label: '动态', Icon: Newspaper },
  { name: 'library', label: '资产', Icon: Library },
] as const;

function MuseTabBar({ state, navigation }: any) {
  const scheme = useColorScheme();
  const palette = Colors[scheme];
  const status = useMuseStore((s) => s.status);

  return (
    <View style={styles.tabBarWrap}>
      <BlurView
        intensity={80}
        tint={scheme === 'dark' ? 'dark' : 'light'}
        style={[styles.tabBar, { borderColor: palette.borderSubtle }]}>
        {tabs.map(({ name, label, Icon }, index) => {
          const focused = state.index === index;
          const color = focused ? palette.accentPrimary : palette.textTertiary;
          const badge = name === 'chat' ? status.pendingApprovalCount : 0;
          return (
            <Pressable
              key={name}
              accessibilityRole="button"
              accessibilityLabel={label}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                navigation.navigate(name);
              }}
              style={styles.tabItem}>
              <View>
                <Icon size={22} color={color} strokeWidth={1.75} />
                {badge > 0 && (
                  <View style={[styles.badge, { backgroundColor: palette.statusWarning }]}>
                    <Text style={styles.badgeText}>{badge}</Text>
                  </View>
                )}
              </View>
              <Text style={[styles.tabLabel, { color }]}>{label}</Text>
            </Pressable>
          );
        })}
      </BlurView>
    </View>
  );
}

export default function TabLayout() {
  return (
    <Tabs tabBar={(props) => <MuseTabBar {...props} />} screenOptions={{ headerShown: false }}>
      {tabs.map(({ name }) => (
        <Tabs.Screen key={name} name={name} />
      ))}
    </Tabs>
  );
}

const styles = StyleSheet.create({
  tabBarWrap: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  tabBar: {
    flexDirection: 'row',
    marginHorizontal: Spacing.md,
    marginBottom: Platform.OS === 'ios' ? Spacing.lg : Spacing.md,
    borderRadius: Radius.card,
    borderWidth: 1,
    paddingVertical: Spacing.sm,
    overflow: 'hidden',
  },
  tabItem: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4 },
  tabLabel: { ...Typography.caption },
  badge: {
    position: 'absolute',
    top: -4,
    right: -8,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 10, fontWeight: '700', color: '#FFFFFF' },
});
