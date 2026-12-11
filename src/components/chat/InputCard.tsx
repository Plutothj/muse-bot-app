import * as Haptics from 'expo-haptics';
import { CheckCircle2, SlidersHorizontal } from 'lucide-react-native';
import { MotiView } from 'moti';
import { useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { DateTimeField } from '@/src/components/ui/DateTimeField';
import { restorePII } from '@/src/ai/local/piiRedaction';
import { FlatRadii, useFlatPalette } from '@/src/theme/flat';
import type { InputCardPayload, InputFieldSpec } from '@/src/types/muse';

/**
 * A 1-3 field form for what a choice card cannot express.
 *
 * "帮我规划周末亲子游" needs a headcount, a budget and a drive-time tolerance.
 * Asked in prose that is three sentences to type; as a card it is three taps.
 *
 * Controls are hand-rolled rather than reusing the A2UI catalog: A2UI surfaces
 * are server-driven trees with their own renderer and store, and reaching into
 * it for a fixed six-field form would couple two unrelated lifecycles.
 */

type Props = {
  card: InputCardPayload;
  onSubmit: (values: Record<string, unknown>, summary: string) => void;
  onSkip: () => void;
};

/** Short human answer per field, used for the collapsed receipt. */
function summariseValue(field: InputFieldSpec, value: unknown): string {
  if (value === undefined || value === null || value === '') return '';
  if (field.type === 'toggle') return value ? field.label : '';
  if (field.type === 'multi_select') {
    const list = Array.isArray(value) ? value : [];
    const labels = list
      .map((entry) => field.options?.find((option) => option.value === entry)?.label ?? entry)
      .filter(Boolean);
    return labels.join('/');
  }
  if (field.type === 'single_select') {
    const option = field.options?.find((entry) => entry.value === value);
    return option?.label ?? String(value);
  }
  return String(value);
}

export function InputCard({ card, onSubmit, onSkip }: Props) {
  const palette = useFlatPalette();
  const [values, setValues] = useState<Record<string, unknown>>(() => {
    const initial: Record<string, unknown> = {};
    for (const field of card.fields) {
      if (field.defaultValue !== undefined) initial[field.name] = field.defaultValue;
      // A slider with no default would render at 0 and read as a real answer.
      if (field.type === 'slider' && initial[field.name] === undefined && field.min !== undefined) {
        initial[field.name] = field.min;
      }
    }
    return initial;
  });
  const [touched, setTouched] = useState(false);

  const collapsed = card.status !== 'pending' && card.status !== 'submitting';
  if (collapsed) {
    const skipped = card.status === 'superseded' || card.status === 'expired';
    const Icon = skipped ? SlidersHorizontal : CheckCircle2;
    return (
      <View
        style={[
          styles.receipt,
          {
            backgroundColor: palette.surface,
            borderColor: palette.border,
            opacity: skipped ? 0.55 : 1,
          },
        ]}
      >
        <Icon size={15} color={skipped ? palette.textTertiary : palette.success} />
        <Text numberOfLines={1} style={[styles.receiptText, { color: palette.textSecondary }]}>
          {card.resolvedSummary ?? (skipped ? `已跳过 · ${restorePII(card.title)}` : `已提交 · ${restorePII(card.title)}`)}
        </Text>
      </View>
    );
  }

  const submitting = card.status === 'submitting';
  const missingRequired = card.fields.some(
    (field) =>
      field.required &&
      (values[field.name] === undefined ||
        values[field.name] === '' ||
        (Array.isArray(values[field.name]) && (values[field.name] as unknown[]).length === 0)),
  );

  const submit = () => {
    if (submitting || !touched || missingRequired) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const summary = card.fields
      .map((field) => summariseValue(field, values[field.name]))
      .filter(Boolean)
      .join(' · ');
    onSubmit(values, summary);
  };

  const setValue = (name: string, value: unknown) => {
    setTouched(true);
    setValues((current) => ({ ...current, [name]: value }));
  };

  return (
    <MotiView
      from={{ opacity: 0, translateY: 6 }}
      animate={{ opacity: 1, translateY: 0 }}
      style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
    >
      <Text style={[styles.title, { color: palette.text }]}>{restorePII(card.title)}</Text>
      {card.subtitle ? (
        <Text style={[styles.subtitle, { color: palette.textSecondary }]}>{restorePII(card.subtitle)}</Text>
      ) : null}

      {card.fields.map((field) => (
        <View key={field.name} style={styles.field}>
          <Text style={[styles.label, { color: palette.textSecondary }]}>
            {restorePII(field.label)}
            {field.required ? '' : '（可选）'}
          </Text>

          {field.type === 'text' ? (
            <TextInput
              value={String(values[field.name] ?? '')}
              onChangeText={(text) => setValue(field.name, text)}
              placeholder={field.placeholder}
              placeholderTextColor={palette.textTertiary}
              style={[
                styles.input,
                {
                  color: palette.text,
                  borderColor: palette.border,
                  backgroundColor: palette.surfaceAlt,
                },
              ]}
            />
          ) : field.type === 'single_select' || field.type === 'multi_select' ? (
            <View style={styles.chipRow}>
              {(field.options ?? []).map((option) => {
                const multi = field.type === 'multi_select';
                const current = values[field.name];
                const active = multi
                  ? Array.isArray(current) && current.includes(option.value)
                  : current === option.value;
                return (
                  <Pressable
                    key={option.value}
                    onPress={() => {
                      if (multi) {
                        const list = Array.isArray(current) ? (current as string[]) : [];
                        setValue(
                          field.name,
                          list.includes(option.value)
                            ? list.filter((entry) => entry !== option.value)
                            : [...list, option.value],
                        );
                      } else {
                        setValue(field.name, option.value);
                      }
                    }}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? palette.primarySoft : palette.surfaceAlt,
                        borderColor: active ? palette.primary : palette.border,
                      },
                    ]}
                  >
                    <Text style={{ color: active ? palette.primary : palette.textSecondary, fontSize: 12 }}>
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : field.type === 'toggle' ? (
            <Switch
              value={Boolean(values[field.name])}
              onValueChange={(next) => setValue(field.name, next)}
              trackColor={{ true: palette.primary, false: palette.border }}
            />
          ) : field.type === 'slider' ? (
            // Stepped selector instead of a drag slider: a 3-4 bucket budget is
            // faster to hit and does not need precise dragging on a phone.
            <View style={styles.chipRow}>
              {stepsFor(field).map((value) => {
                const active = values[field.name] === value;
                return (
                  <Pressable
                    key={value}
                    onPress={() => setValue(field.name, value)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? palette.primarySoft : palette.surfaceAlt,
                        borderColor: active ? palette.primary : palette.border,
                      },
                    ]}
                  >
                    <Text style={{ color: active ? palette.primary : palette.textSecondary, fontSize: 12 }}>
                      {value}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : field.type === 'datetime' ? (
            <DateTimeField
              accessibilityLabel={field.label}
              mode="datetime"
              value={String(values[field.name] ?? '')}
              placeholder={field.placeholder ?? '选择日期时间'}
              onChange={(text) => setValue(field.name, text)}
            />
          ) : (
            <TextInput
              value={String(values[field.name] ?? '')}
              onChangeText={(text) => setValue(field.name, text)}
              placeholder={field.placeholder ?? '例如 外滩附近'}
              placeholderTextColor={palette.textTertiary}
              style={[
                styles.input,
                {
                  color: palette.text,
                  borderColor: palette.border,
                  backgroundColor: palette.surfaceAlt,
                },
              ]}
            />
          )}
        </View>
      ))}

      <View style={styles.actions}>
        <Pressable onPress={onSkip} disabled={submitting} style={styles.skip}>
          <Text style={{ color: palette.textTertiary, fontSize: 13 }}>跳过</Text>
        </Pressable>
        <Pressable
          onPress={submit}
          disabled={submitting || !touched || missingRequired}
          style={[
            styles.primary,
            { backgroundColor: missingRequired || !touched ? palette.surfaceAlt : palette.primary },
          ]}
        >
          <Text
            style={{
              color: missingRequired || !touched ? palette.textTertiary : '#FFFFFF',
              fontSize: 14,
              fontWeight: '600',
            }}
          >
            {submitting ? '提交中…' : card.submitLabel}
          </Text>
        </Pressable>
      </View>
    </MotiView>
  );
}

/** Four evenly spaced buckets, clamped to the declared range. */
function stepsFor(field: InputFieldSpec): number[] {
  const min = field.min ?? 0;
  const max = field.max ?? Math.max(min + 3, 3);
  const step = field.step ?? Math.max(1, Math.round((max - min) / 3));
  const values: number[] = [];
  for (let value = min; value <= max + 1e-6; value += step) values.push(Math.round(value));
  return values.slice(0, 5);
}

const styles = StyleSheet.create({
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: FlatRadii.card,
    paddingVertical: 14,
    paddingHorizontal: 16,
    gap: 8,
  },
  title: { fontSize: 15, fontWeight: '600' },
  subtitle: { fontSize: 13, lineHeight: 18 },
  field: { gap: 6, marginTop: 4 },
  label: { fontSize: 12 },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: FlatRadii.control,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: FlatRadii.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 12, marginTop: 8 },
  skip: { paddingVertical: 10, paddingHorizontal: 8 },
  primary: {
    height: 44,
    minWidth: 96,
    borderRadius: FlatRadii.control,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  receipt: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 42,
    paddingHorizontal: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
  },
  receiptText: { flex: 1, fontSize: 13 },
});
