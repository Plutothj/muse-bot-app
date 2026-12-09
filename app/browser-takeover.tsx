import { router, useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Shield } from 'lucide-react-native';
import { Text, View } from 'react-native';
import { WebView } from 'react-native-webview';

import {
  PageHeader,
  PrimaryButton,
  SecondaryButton,
  TextButton,
  Typography,
  useSpecPalette,
} from '@/src/components/ui/spec';

/**
 * 云端浏览器人工接管 — amber safety strip, the live page, and two explicit
 * exits: hand back to Muse or cancel the task.
 *
 * The page itself stays a sandboxed WebView; only http(s) navigation is
 * followed, so an intent:// link cannot leave the takeover.
 */
export default function BrowserTakeoverScreen() {
  const params = useLocalSearchParams<{ url?: string }>();
  const url = params.url ?? 'https://amctheatres.com';
  const palette = useSpecPalette();

  return (
    <View style={{ flex: 1, backgroundColor: palette.bgCanvas }}>
      <PageHeader
        left="back"
        title="人工接管浏览器"
        bordered
        right={<TextButton label="终止" tone="danger" onPress={() => router.back()} />}
      />

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingVertical: 10,
          paddingHorizontal: 16,
          backgroundColor: palette.statusWarnSoft,
        }}>
        <Shield size={16} color={palette.statusWarning} />
        <Text style={[Typography.caption, { flex: 1, color: palette.statusWarning, fontWeight: '500' }]}>
          你正在直接操作云端浏览器，密码与验证码不会发给模型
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
        style={{ flex: 1 }}
      />

      <View
        style={{
          paddingHorizontal: 18,
          paddingTop: 12,
          paddingBottom: 28,
          gap: 10,
          borderTopWidth: 1,
          borderTopColor: palette.borderSubtle,
        }}>
        <PrimaryButton
          label="我已完成，交回 Muse"
          onPress={() => {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            router.back();
          }}
        />
        <SecondaryButton label="暂不登录，取消本次任务" onPress={() => router.back()} />
      </View>
    </View>
  );
}
