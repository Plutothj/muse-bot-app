import { BottomSheetTextInput } from '@gorhom/bottom-sheet';
import { useState } from 'react';
import { Pressable, Text, View, type TextInputProps } from 'react-native';
import * as Haptics from 'expo-haptics';

import type { ImportantDate } from '@/src/api/memory';
import { DateTimeField, formatLocalDate, parseLooseDate } from '@/src/components/ui/DateTimeField';
import { FieldLabel, SpecSwitch, Typography, useSpecPalette } from '@/src/components/ui/spec';

export function MemorySheetInput({ style, onFocus, onBlur, ...props }: TextInputProps) {
  const palette = useSpecPalette();
  const [focused, setFocused] = useState(false);
  return <BottomSheetTextInput {...props} placeholderTextColor={palette.textTertiary}
    onFocus={(event) => { setFocused(true); onFocus?.(event); }} onBlur={(event) => { setFocused(false); onBlur?.(event); }}
    style={[Typography.bodyChat, { minHeight: 46, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, color: palette.textPrimary, backgroundColor: palette.bgSubtle, borderColor: focused ? palette.accentPrimary : palette.borderSubtle }, style]} />;
}

export function MemoryChoices<T extends string>({ label, value, items, onChange, disabled }: {
  label: string;
  value: T;
  items: ReadonlyArray<{ key: T; label: string }>;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const palette = useSpecPalette();
  return (
    <View style={{ gap: 8 }} accessibilityLabel={label}>
      <FieldLabel>{label}</FieldLabel>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {items.map((item) => (
          <Pressable key={item.key} accessibilityRole="radio" accessibilityLabel={item.label} accessibilityState={{ checked: value === item.key, disabled }} disabled={disabled}
            onPress={() => { void Haptics.selectionAsync(); onChange(item.key); }}
            style={{ minHeight: 44, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: value === item.key ? palette.accentPrimary : palette.borderSubtle, backgroundColor: value === item.key ? palette.accentSoft : palette.bgCanvas, opacity: disabled ? 0.5 : 1 }}>
            <Text style={[Typography.rowTitle, { color: value === item.key ? palette.accentPrimary : palette.textSecondary }]}>{item.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export function ImportantDateFields({ value, onChange, disabled }: { value: ImportantDate; onChange: (value: ImportantDate) => void; disabled?: boolean }) {
  const palette = useSpecPalette();
  const set = <K extends keyof ImportantDate>(key: K, next: ImportantDate[K]) => onChange({ ...value, [key]: next });
  return (
    <View style={{ gap: 16 }}>
      <View><FieldLabel>日期名称</FieldLabel><MemorySheetInput accessibilityLabel="日期名称" editable={!disabled} value={value.title} maxLength={100} placeholder="如：妈妈的生日、结婚纪念日" onChangeText={(text) => set('title', text)} /></View>
      <View><FieldLabel>人物</FieldLabel><MemorySheetInput accessibilityLabel="日期相关人物" editable={!disabled} value={value.person} maxLength={80} placeholder="如：我、妈妈、小林；也可留空" onChangeText={(text) => set('person', text)} /></View>
      <MemoryChoices label="历法" value={value.calendar} items={[{ key: 'gregorian', label: '公历' }, { key: 'lunar', label: '农历' }, { key: 'unknown', label: '待确认' }]} disabled={disabled}
        onChange={(calendar) => onChange({ ...value, calendar, remind: calendar === 'gregorian' ? value.remind : false })} />
      <View>
        <FieldLabel>{value.calendar === 'gregorian' ? '日期' : '日期原话'}</FieldLabel>
        {value.calendar === 'gregorian' ? (
          <DateTimeField
            accessibilityLabel="重要日期"
            mode="date"
            disabled={disabled}
            value={value.date}
            placeholder={value.repeat === 'yearly' ? '选择月日（每年重复）' : '选择日期'}
            formatValue={(d) =>
              value.repeat === 'yearly'
                ? `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
                : formatLocalDate(d)
            }
            displayValue={(stored) => {
              const picked = parseLooseDate(stored);
              if (!picked) return stored;
              // Yearly dates are stored as MM-DD: showing a concrete year would imply a one-off date.
              return value.repeat === 'yearly'
                ? `${picked.getMonth() + 1}月${picked.getDate()}日 · 每年`
                : `${picked.getFullYear()}年${picked.getMonth() + 1}月${picked.getDate()}日`;
            }}
            onChange={(date) => set('date', date)}
          />
        ) : (
          <MemorySheetInput accessibilityLabel="重要日期" editable={!disabled} value={value.date} maxLength={60} autoCapitalize="none" placeholder="保留原话，例如：农历八月十五" onChangeText={(text) => set('date', text)} />
        )}
      </View>
      <MemoryChoices label="重复" value={value.repeat} items={[{ key: 'yearly', label: '每年同日' }, { key: 'once', label: '仅这一次' }]} disabled={disabled} onChange={(repeat) => set('repeat', repeat)} />
      <View><FieldLabel>日期所在时区</FieldLabel><MemorySheetInput accessibilityLabel="日期所在时区" editable={!disabled} value={value.timeZone} autoCapitalize="none" autoCorrect={false} placeholder="Asia/Shanghai" onChangeText={(text) => set('timeZone', text)} /></View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={[Typography.rowTitle, { color: palette.textPrimary }]}>允许主动关心</Text>
          <Text style={[Typography.caption, { color: palette.textSecondary }]}>{value.calendar === 'gregorian' ? 'Muse 会结合你的状态判断是否提醒；关闭后停止使用该日期主动提醒。' : '可保存与查看；农历转换与待确认日期暂不用于年度提醒。'}</Text>
        </View>
        <SpecSwitch value={value.calendar === 'gregorian' && value.remind} disabled={disabled || value.calendar !== 'gregorian'} accessibilityLabel="允许基于这个日期主动关心" onChange={(remind) => set('remind', remind)} />
      </View>
    </View>
  );
}
