import DateTimePicker from '@react-native-community/datetimepicker';
import { CalendarDays, ChevronDown, Clock } from 'lucide-react-native';
import { useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import { useSpecPalette } from '@/src/components/ui/spec';

export type DateTimeFieldMode = 'date' | 'time' | 'datetime';

const pad = (n: number) => String(n).padStart(2, '0');

/** `2026-12-20` in local time (toISOString would shift the day by timezone). */
export function formatLocalDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatLocalTime(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatLocalDateTime(d: Date): string {
  return `${formatLocalDate(d)} ${formatLocalTime(d)}`;
}

/**
 * Lenient parse for values already stored by earlier free-text input:
 * ISO-ish strings, bare `MM-DD` (yearly dates) and bare `HH:mm`.
 */
export function parseLooseDate(value: string): Date | null {
  const text = value.trim();
  if (!text) return null;
  const timeOnly = text.match(/^(\d{1,2}):(\d{2})$/);
  if (timeOnly) {
    const d = new Date();
    d.setHours(Number(timeOnly[1]), Number(timeOnly[2]), 0, 0);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  const monthDay = text.match(/^(\d{1,2})-(\d{1,2})$/);
  if (monthDay) {
    const d = new Date(new Date().getFullYear(), Number(monthDay[1]) - 1, Number(monthDay[2]));
    return Number.isFinite(d.getTime()) ? d : null;
  }
  const parsed = new Date(text);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function prettyLabel(value: string, mode: DateTimeFieldMode): string {
  const d = parseLooseDate(value);
  if (!d) return value;
  const date = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  const time = formatLocalTime(d);
  return mode === 'date' ? date : mode === 'time' ? time : `${date} ${time}`;
}

type Props = {
  /** Stored string value (format depends on the caller via formatValue). */
  value: string;
  onChange: (next: string) => void;
  mode?: DateTimeFieldMode;
  /** Date -> stored string. Defaults to the mode's local format. */
  formatValue?: (d: Date) => string;
  /** Stored string -> picker seed. Defaults to parseLooseDate. */
  parseValue?: (s: string) => Date | null;
  /** Stored string -> shown label. Defaults to a localized pretty format. */
  displayValue?: (s: string) => string;
  placeholder?: string;
  disabled?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
};

/**
 * Tappable date/time field backed by the native picker (the third-party
 * @react-native-community/datetimepicker), replacing hand-typed date text.
 *
 * Android opens the system dialog (datetime chains date -> time); iOS gets a
 * spinner sheet with confirm/cancel; web falls back to a plain text input
 * because the native picker has no web implementation.
 */
export function DateTimeField({
  value,
  onChange,
  mode = 'date',
  formatValue,
  parseValue,
  displayValue,
  placeholder,
  disabled = false,
  accessibilityLabel,
  style,
  textStyle,
}: Props) {
  const palette = useSpecPalette();
  const [pickerMode, setPickerMode] = useState<DateTimeFieldMode | null>(null);
  const [draft, setDraft] = useState<Date>(() => new Date());

  const format = formatValue ?? (mode === 'time' ? formatLocalTime : mode === 'datetime' ? formatLocalDateTime : formatLocalDate);
  const parse = parseValue ?? parseLooseDate;

  if (Platform.OS === 'web') {
    return (
      <TextInput
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled }}
        editable={!disabled}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={palette.textTertiary}
        autoCorrect={false}
        autoCapitalize="none"
        style={[styles.field, styles.webInput, { borderColor: palette.borderSubtle, backgroundColor: palette.bgCanvas, color: palette.textPrimary }, style]}
      />
    );
  }

  const open = () => {
    if (disabled) return;
    setDraft(parse(value) ?? new Date());
    // Android has no single datetime dialog: show the date step, then chain
    // into the time step on selection (handled in onNativeChange).
    setPickerMode(mode === 'datetime' && Platform.OS === 'android' ? 'date' : mode);
  };

  const onNativeChange = (event: { type: string }, picked?: Date) => {
    if (event.type === 'dismissed' || event.type === 'negativeButtonPressed' || !picked) {
      setPickerMode(null);
      return;
    }
    if (mode === 'datetime' && Platform.OS === 'android' && pickerMode === 'date') {
      setDraft(picked);
      setPickerMode('time');
      return;
    }
    onChange(format(picked));
    setPickerMode(null);
  };

  const Icon = mode === 'time' ? Clock : CalendarDays;
  const shown = value ? (displayValue ? displayValue(value) : prettyLabel(value, mode)) : '';

  return (
    <View style={style}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled, expanded: pickerMode !== null }}
        disabled={disabled}
        onPress={open}
        style={({ pressed }) => [
          styles.field,
          {
            borderColor: palette.borderSubtle,
            backgroundColor: palette.bgCanvas,
            opacity: disabled ? 0.5 : pressed ? 0.75 : 1,
          },
        ]}
      >
        <Icon size={16} color={palette.textSecondary} />
        <Text
          numberOfLines={1}
          style={[styles.text, { color: shown ? palette.textPrimary : palette.textTertiary }, textStyle]}
        >
          {shown || placeholder || '请选择'}
        </Text>
        <ChevronDown size={15} color={palette.textTertiary} />
      </Pressable>

      {pickerMode && Platform.OS !== 'ios' ? (
        <DateTimePicker
          value={draft}
          mode={pickerMode}
          display="default"
          onChange={onNativeChange}
        />
      ) : null}

      {Platform.OS === 'ios' ? (
        <Modal visible={pickerMode !== null} transparent animationType="slide" onRequestClose={() => setPickerMode(null)}>
          <Pressable style={styles.backdrop} onPress={() => setPickerMode(null)}>
            <Pressable
              style={[styles.sheet, { backgroundColor: palette.bgCanvas, borderColor: palette.borderSubtle }]}
              onPress={() => undefined}
            >
              <DateTimePicker
                value={draft}
                mode={mode}
                display="spinner"
                onChange={(_, picked) => {
                  if (picked) setDraft(picked);
                }}
              />
              <View style={styles.actions}>
                <Pressable accessibilityRole="button" onPress={() => setPickerMode(null)} style={styles.action}>
                  <Text style={{ color: palette.textSecondary, fontSize: 15 }}>取消</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    onChange(format(draft));
                    setPickerMode(null);
                  }}
                  style={styles.action}
                >
                  <Text style={{ color: palette.accentPrimary, fontSize: 15, fontWeight: '600' }}>确定</Text>
                </Pressable>
              </View>
            </Pressable>
          </Pressable>
        </Modal>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 46,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  webInput: { fontSize: 14.5 },
  text: { flex: 1, fontSize: 14.5 },
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingBottom: 20,
    alignItems: 'center',
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignSelf: 'stretch',
    marginTop: 4,
  },
  action: { paddingVertical: 10, paddingHorizontal: 16 },
});
