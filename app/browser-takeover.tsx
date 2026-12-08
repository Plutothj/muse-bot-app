import { router, useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { ArrowLeft, ShieldAlert } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';

import { useColorScheme } from '@/components/useColorScheme';
import { Colors } from '@/src/theme/tokens';

export default function BrowserTakeoverScreen() {
  const params = useLocalSearchParams<{ url?: string }>();
  const url = params.url ?? 'https://amctheatres.com';
  const scheme = useColorScheme();
  const palette = Colors[scheme];

  return (
    <View style={[styles.container, { backgroundColor: palette.bgCanvas }]}>
      <View style={[styles.banner, { backgroundColor: palette.accentSoft, borderBottomColor: palette.borderSubtle }]}>
        <ShieldAlert size={16} color={palette.statusWarning} />
        <Text style={[styles.bannerText, { color: palette.textPrimary }]}>
          你正在接管浏览器 · Muse 将在你交还后继续
        </Text>
      </View>
      <WebView
        source={{ uri: url }}
        startInLoadingState
        // Only follow normal web navigation; anything else (intents, custom
        // schemes) stays inside the sandbox.
        onShouldStartLoadWithRequest={(request) =>
          request.url.startsWith('https://') || request.url.startsWith('http://')
        }
        style={styles.webview}
      />
      <View style={[styles.footer, { borderTopColor: palette.borderSubtle }]}>
        <Pressable
          style={[styles.secondary, { borderColor: palette.borderStrong }]}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            router.back();
          }}>
          <ArrowLeft size={16} color={palette.textPrimary} />
          <Text style={[styles.secondaryText, { color: palette.textPrimary }]}>返回</Text>
        </Pressable>
        <Pressable
          style={[styles.primary, { backgroundColor: palette.accentPrimary }]}
          onPress={() => {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            router.back();
          }}>
          <Text style={styles.primaryText}>交还给 Muse</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  banner: {
    paddingTop: 56,
    paddingHorizontal: 16,
    paddingBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  bannerText: { fontSize: 12, fontWeight: '600', flex: 1 },
  webview: { flex: 1 },
  footer: {
    flexDirection: 'row',
    gap: 12,
    padding: 16,
    paddingBottom: 32,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  secondary: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 9999,
    borderWidth: 1,
    paddingVertical: 12,
  },
  secondaryText: { fontWeight: '600' },
  primary: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 9999, paddingVertical: 12 },
  primaryText: { color: '#FFFFFF', fontWeight: '700' },
});
