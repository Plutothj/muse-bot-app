import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { BellRing, Footprints, MapPin, Smartphone } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import {
  OnboardingShell,
  PrimaryButton,
  useOnboardTheme,
} from '@/src/components/onboarding/OnboardingShell';
import { loadOnboarding, saveOnboarding } from '@/src/store/useOnboardingStore';

const CARDS = [
  {
    key: 'location',
    icon: MapPin,
    color: '#0064E0',
    title: '位置与常用围栏',
    description: '出门降雨提醒、快到家顺路提醒取件',
  },
  {
    key: 'notifications',
    icon: BellRing,
    color: '#10B981',
    title: '通知栏生活感知',
    description: '自动提取快递取件码与消费记账，本地丢弃验证码',
  },
  {
    key: 'motion',
    icon: Footprints,
    color: '#A855F7',
    title: '运动与步数同步',
    description: '识别跑步与每日步数，自动更新长期目标',
  },
  {
    key: 'accessibility',
    icon: Smartphone,
    color: '#F59E0B',
    title: '无障碍跨 App 自动化',
    description: '代操作外卖、打车等 App，发送前原生硬拦截',
    badge: '进阶可选',
  },
] as const;

export default function PermissionsScreen() {
  const palette = useOnboardTheme();
  const initial = loadOnboarding();
  const [enabled, setEnabled] = useState<Record<string, boolean>>(initial.permissions);

  async function toggle(key: string, value: boolean) {
    if (value) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      try {
        if (key === 'location') {
          const Location = await import('expo-location');
          await Location.requestForegroundPermissionsAsync();
        } else if (key === 'notifications') {
          // Only the OS grant decides this switch. Push-token registration is
          // best-effort: a deployment without FCM must not make the toggle look
          // broken when the user has already allowed notifications.
          const { enableNotifications } = await import('@/src/notifications');
          const result = await enableNotifications();
          if (!result.granted) return;
          if (result.pushError) {
            console.warn('[onboarding] push registration skipped:', result.pushError);
          }
        } else if (key === 'motion') {
          // Steps come from the activity/pedometer APIs; asking here means the
          // toggle reflects a real system grant instead of local state only.
          const { Pedometer } = await import('expo-sensors');
          const granted = await Pedometer.requestPermissionsAsync();
          if (!granted.granted) return;
        } else if (key === 'accessibility') {
          // Accessibility has no runtime prompt; send the user to the system
          // settings page where it is actually granted.
          const IntentLauncher = await import('expo-intent-launcher');
          await IntentLauncher.startActivityAsync(
            'android.settings.ACCESSIBILITY_SETTINGS',
          );
        }
      } catch {
        // Permission denied keeps the toggle off.
        return;
      }
    }
    setEnabled((current) => ({ ...current, [key]: value }));
  }

  function finish() {
    saveOnboarding({ permissions: enabled });
    router.push('/(onboarding)/ready' as never);
  }

  return (
    <OnboardingShell
      palette={palette}
      step={2}
      onBack={() => router.back()}
      onSkip={() => {
        saveOnboarding({ hasCompletedOnboarding: true });
        router.replace('/' as never);
      }}
      skipLabel="稍后设置"
      footer={<PrimaryButton label="继续" palette={palette} onPress={finish} />}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: palette.title }]}>开启感知，让它真正懂你</Text>
        <Text style={[styles.subtitle, { color: palette.subtitle }]}>
          所有开关随时可关，敏感数据绝不外泄
        </Text>
      </View>

      <View style={styles.cardList}>
        {CARDS.map((card) => {
          const Icon = card.icon;
          return (
            <View
              key={card.key}
              style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <View style={[styles.iconBlock, { backgroundColor: `${card.color}1A` }]}>
                <Icon size={19} color={card.color} />
              </View>
              <View style={styles.cardBody}>
                <View style={styles.cardTitleRow}>
                  <Text style={[styles.cardTitle, { color: palette.title }]}>{card.title}</Text>
                  {'badge' in card && card.badge ? (
                    <View style={[styles.badge, { backgroundColor: palette.chipBg }]}>
                      <Text style={{ color: palette.accent, fontSize: 10, fontWeight: '600' }}>
                        {card.badge}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text style={[styles.cardDesc, { color: palette.subtitle }]}>{card.description}</Text>
              </View>
              <Pressable onPress={() => toggle(card.key, !enabled[card.key])}>
                <Switch
                  value={enabled[card.key]}
                  onValueChange={(value) => toggle(card.key, value)}
                  trackColor={{ true: palette.accent }}
                />
              </Pressable>
            </View>
          );
        })}
      </View>
    </OnboardingShell>
  );
}

const styles = StyleSheet.create({
  header: { gap: 8, paddingTop: 12 },
  title: { fontSize: 26, fontWeight: '700', letterSpacing: -0.5 },
  subtitle: { fontSize: 14, lineHeight: 21 },
  cardList: { gap: 12 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 20, padding: 14 },
  iconBlock: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  cardBody: { flex: 1, gap: 4 },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '600' },
  badge: { borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2 },
  cardDesc: { fontSize: 12.5, lineHeight: 18 },
});
