import { Text, TextInput, View } from 'react-native';

import {
  Segmented,
  SpecPage,
  SpecSwitch,
  SurfaceBlock,
  useSpecPalette,
} from '@/src/components/ui/spec';
import { Typography } from '@/src/theme/tokens';
import { useContextStore } from '@/src/store/useContextStore';
import type { ProactivityLevel } from '@/src/types/context';

/**
 * 主动性与勿扰 — level segmented control, one premium block for the quiet-hours
 * window, and a hairline switch row. The emergency carve-out is stated once.
 */

const LEVELS: ReadonlyArray<{ key: ProactivityLevel; label: string }> = [
  { key: 'off', label: '关闭' },
  { key: 'urgent_only', label: '仅紧急' },
  { key: 'balanced', label: '适中' },
  { key: 'proactive', label: '积极' },
];

export default function ProactivityScreen() {
  const palette = useSpecPalette();
  const proactivity = useContextStore((s) => s.proactivity);
  const setProactivity = useContextStore((s) => s.setProactivity);
  const quietHours = useContextStore((s) => s.quietHours);
  const setQuietHours = useContextStore((s) => s.setQuietHours);

  return (
    <SpecPage header={{ left: 'back', title: '主动性与勿扰' }}>
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textSecondary }}>主动提醒风格</Text>
        <Segmented items={LEVELS} value={proactivity} onChange={setProactivity} />
        <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 2 }]}>
          {proactivity === 'off'
            ? '只在对话中回应，不做任何主动提醒。'
            : proactivity === 'urgent_only'
              ? '只推送航班取消、临近截止与待审批事项。'
              : proactivity === 'balanced'
                ? '重要变化主动提醒，其余静默写入简报。'
                : '更频繁地给出建议与定时简报。'}
        </Text>
      </View>

      <SurfaceBlock>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 14.5, fontWeight: '600', color: palette.textPrimary }}>夜间勿扰时段</Text>
            <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 1 }]}>
              期间非紧急提醒会延迟到次日早晨
            </Text>
          </View>
          <SpecSwitch
            value={quietHours.enabled}
            accessibilityLabel="夜间勿扰"
            onChange={(enabled) => setQuietHours({ enabled })}
          />
        </View>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            marginTop: 12,
            borderTopWidth: 1,
            borderTopColor: palette.borderSubtle,
            paddingTop: 12,
          }}>
          <TimeField value={quietHours.start} onChange={(start) => setQuietHours({ start })} />
          <Text style={[Typography.caption, { color: palette.textTertiary }]}>至</Text>
          <TimeField value={quietHours.end} onChange={(end) => setQuietHours({ end })} />
          <Text style={[Typography.caption, { color: palette.textTertiary, flex: 1, textAlign: 'right' }]}>
            24 小时制
          </Text>
        </View>
      </SurfaceBlock>

      <Text style={[Typography.caption, { color: palette.textTertiary }]}>
        紧急事件（航班取消、截止前 2 小时）仍会触达，不受勿扰时段限制。
      </Text>
    </SpecPage>
  );
}

function TimeField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const palette = useSpecPalette();
  return (
    <TextInput
      value={value}
      onChangeText={onChange}
      placeholder="22:30"
      placeholderTextColor={palette.textTertiary}
      keyboardType="numbers-and-punctuation"
      maxLength={5}
      style={{
        minWidth: 76,
        textAlign: 'center',
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: palette.borderSubtle,
        backgroundColor: palette.bgCanvas,
        color: palette.textPrimary,
        fontSize: 14.5,
        fontWeight: '600',
        includeFontPadding: false,
      }}
    />
  );
}
