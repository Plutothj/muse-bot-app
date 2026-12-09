import { router } from 'expo-router';
import { Text, View } from 'react-native';

import { apiFetch } from '@/src/api/http';
import { OnboardingShell } from '@/src/components/onboarding/OnboardingShell';
import {
  ListRow,
  PrimaryButton,
  SurfaceBlock,
  Typography,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { useContextStore } from '@/src/store/useContextStore';
import {
  generateProactivePreferences,
  generateSoulMarkdown,
  loadOnboarding,
  saveOnboarding,
  TONE_OPTIONS,
} from '@/src/store/useOnboardingStore';

/**
 * 引导 4 · 准备就绪 — a receipt of the three choices just made, then into the app.
 */
export default function ReadyScreen() {
  const palette = useSpecPalette();
  const state = loadOnboarding();
  const online = useContextStore((s) => s.sync.online);
  const toneLabel = TONE_OPTIONS.find((option) => option.id === state.tone)?.label ?? '务实精简';
  const greeting = state.userName.trim() || '朋友';

  function enter() {
    const next = saveOnboarding({ hasCompletedOnboarding: true });
    const soul = generateSoulMarkdown(next);
    const proactive = generateProactivePreferences(next);
    // Persisted locally; the backend can later pull these two documents.
    try {
      const mmkv = require('react-native-mmkv').createMMKV();
      mmkv.set('SOUL.md', soul);
      mmkv.set('PROACTIVE_PREFERENCES.md', proactive);
    } catch {
      // Non-fatal: onboarding still completes.
    }

    // Upload the persona documents so the cloud agent uses them from the first
    // turn. The memory API only whitelists USER.md / MEMORY.md / SOUL.md, so the
    // proactive preferences are appended to SOUL.md rather than rejected.
    void apiFetch('/v1/memory/files/SOUL.md', {
      method: 'PUT',
      body: {
        content: `${soul}

---

${proactive}`,
      },
    }).catch((error) => console.warn('[onboarding] persona upload failed', error));

    router.replace('/' as never);
  }

  return (
    <OnboardingShell
      step={4}
      onBack={() => router.back()}
      footer={<PrimaryButton label="进入 Muse" onPress={enter} />}>
      <View style={{ gap: 6 }}>
        <Text style={[Typography.pageTitle, { color: palette.textPrimary }]}>
          准备就绪，{greeting}
        </Text>
        <Text style={[Typography.caption, { color: palette.textSecondary }]}>
          以下是你刚刚确认的默认偏好
        </Text>
      </View>

      <SurfaceBlock>
        <ListRow title="沟通风格" value={toneLabel} />
        <ListRow
          title="定位精度"
          value={state.permissions.location ? '精确位置' : '暂未开启'}
        />
        <ListRow
          last
          title="私有服务器"
          right={
            <Text
              style={[
                Typography.caption,
                { fontWeight: '500', color: online ? palette.statusRunning : palette.textTertiary },
              ]}>
              {online ? '已连接' : '离线'}
            </Text>
          }
        />
      </SurfaceBlock>
    </OnboardingShell>
  );
}
