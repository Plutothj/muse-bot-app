import * as Haptics from 'expo-haptics';
import {
  AlertCircle,
  Calendar,
  Check,
  ChevronDown,
  Clock,
  Heart,
  ShoppingCart,
  Star,
  User,
  Wallet,
} from 'lucide-react-native';
import { MotiView } from 'moti';
import { memo, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { MotionPresets } from '@/src/theme/motion';
import { FlatRadii, useFlatPalette } from '@/src/theme/flat';
import { getByPointer, resolveBinding } from './jsonPointer';
import type { A2UIComponent, A2UISurface } from './types';

/**
 * Explicit icon map for the A2UI vocabulary.
 *
 * Kept separate from the heuristic fallback below so a documented name always
 * resolves to the same glyph, even if a substring rule would have matched
 * something else first.
 */
const ICONS: Record<string, typeof Star> = {
  star: Star,
  check: Check,
  clock: Clock,
  calendar: Calendar,
  heart: Heart,
  cart: ShoppingCart,
  wallet: Wallet,
  user: User,
  alert: AlertCircle,
};

type NodeProps = {
  componentId: string;
  surface: A2UISurface;
  onAction: (actionName: string, context: Record<string, unknown>) => void;
  onChangeData: (path: string, value: unknown) => void;
  depth?: number;
  /**
   * The current row when rendering inside a List template.
   *
   * A2UI template bindings are relative to the row (`/title`), while plain
   * bindings are absolute against the surface data model. Without this the
   * template rendered N copies of the same static skeleton, because every
   * lookup resolved against the whole model.
   */
  itemScope?: unknown;
};

function nestedValue(surface: A2UISurface, binding?: { path?: string }) {
  if (!binding?.path) return undefined;
  return getByPointer(surface.dataModel, binding.path);
}

const Node = memo(function Node({
  componentId,
  surface,
  onAction,
  onChangeData,
  depth = 0,
  itemScope,
}: NodeProps) {
  const palette = useFlatPalette();
  const component = surface.componentsMap[componentId];

  /**
   * Resolves a binding against the row first (list templates), then the surface.
   *
   * A template row is the authoritative context: `/title` inside a List means
   * the row's title, while the same path outside a List means the surface's.
   */
  const bind = (binding: { path?: string } | undefined) => {
    if (!binding?.path) return undefined;
    if (itemScope !== undefined) {
      const scoped = getByPointer(itemScope, binding.path);
      if (scoped !== undefined) return scoped;
    }
    return getByPointer(surface.dataModel, binding.path);
  };

  if (!component) {
    return (
      <Text style={{ color: palette.textTertiary, fontSize: 12 }}>
        [未知组件 {componentId}]
      </Text>
    );
  }

  if (depth > 12) {
    return <Text style={{ color: palette.danger, fontSize: 12 }}>[层级过深]</Text>;
  }

  const renderChildren = () =>
    (component.children ?? (component.child ? [component.child] : [])).map((childId) => (
      <Node
        key={childId}
        componentId={childId}
        surface={surface}
        onAction={onAction}
        onChangeData={onChangeData}
        depth={depth + 1}
        itemScope={itemScope}
      />
    ));

  switch (component.component) {
    case 'Column':
      return <View style={styles.column}>{renderChildren()}</View>;

    case 'Row':
      return <View style={styles.row}>{renderChildren()}</View>;

    case 'Card':
      return (
        <View
          style={[
            styles.card,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}>
          {renderChildren()}
        </View>
      );

    case 'Divider':
      return <View style={[styles.divider, { backgroundColor: palette.border }]} />;

    case 'Text': {
      const text = String(bind(component.text) ?? '');
      const hint = component.usageHint ?? 'body';
      const size = hint === 'h1' ? 22 : hint === 'h2' ? 18 : hint === 'h3' ? 16 : hint === 'caption' ? 12 : 14;
      const weight = hint === 'h1' || hint === 'h2' || hint === 'h3' ? '700' : '400';
      return (
        <Text
          style={{
            color: hint === 'caption' ? palette.textSecondary : palette.text,
            fontSize: size,
            fontWeight: weight as never,
            lineHeight: size * 1.45,
          }}>
          {text}
        </Text>
      );
    }

    case 'Button': {
      const label = String(bind(component.label) ?? '');
      const primary = component.variant !== 'borderless' && component.variant !== 'secondary';
      return (
        <Pressable
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            const context: Record<string, unknown> = {};
            for (const [key, binding] of Object.entries(component.action?.context ?? {})) {
              context[key] = bind(binding);
            }
            onAction(component.action?.name ?? 'unknown', context);
          }}
          style={[
            styles.button,
            primary
              ? { backgroundColor: palette.primary }
              : { backgroundColor: palette.surfaceAlt },
          ]}>
          <Text
            style={{
              color: primary ? '#FFFFFF' : palette.textSecondary,
              fontSize: 14,
              fontWeight: '700',
            }}>
            {label}
          </Text>
        </Pressable>
      );
    }

    case 'CheckBox':
    case 'Checkbox': {
      const path = (component.value as { path?: string })?.path;
      const checked = Boolean(nestedValue(surface, component.value as never));
      const label = String(bind(component.label) ?? '');
      return (
        <Pressable
          onPress={() => {
            if (!path) return;
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onChangeData(path, !checked);
          }}
          style={styles.checkRow}>
          <View
            style={[
              styles.checkbox,
              {
                borderColor: checked ? palette.primary : palette.borderStrong,
                backgroundColor: checked ? palette.primary : 'transparent',
              },
            ]}>
            {checked ? <Text style={{ color: '#FFFFFF', fontSize: 11 }}>✓</Text> : null}
          </View>
          <Text style={{ color: palette.text, fontSize: 14, flex: 1 }}>{label}</Text>
        </Pressable>
      );
    }

    case 'ChoicePicker': {
      const path = (component.selection as { path?: string })?.path;
      const selected = String(nestedValue(surface, component.selection as never) ?? '');
      const label = String(bind(component.label) ?? '');
      const options = (component.options ?? []).map((option) =>
        typeof option === 'string'
          ? { label: option, value: option }
          : { label: String(bind(option.label) ?? ''), value: option.value },
      );
      return (
        <View style={styles.fieldGroup}>
          {label ? <Text style={{ color: palette.textSecondary, fontSize: 12 }}>{label}</Text> : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {options.map((option) => {
                const active = selected === option.value;
                return (
                  <Pressable
                    key={option.value}
                    onPress={() => {
                      if (!path) return;
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                      onChangeData(path, option.value);
                    }}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? palette.primarySoft : palette.surfaceAlt,
                        borderColor: active ? palette.primary : palette.border,
                      },
                    ]}>
                    <Text
                      style={{
                        color: active ? palette.primary : palette.textSecondary,
                        fontSize: 13,
                        fontWeight: '600',
                      }}>
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        </View>
      );
    }

    case 'TextField': {
      const path = (component.value as { path?: string })?.path;
      const value = String(nestedValue(surface, component.value as never) ?? '');
      const label = String(bind(component.label) ?? '');
      return (
        <View style={styles.fieldGroup}>
          {label ? <Text style={{ color: palette.textSecondary, fontSize: 12 }}>{label}</Text> : null}
          <TextInput
            value={value}
            onChangeText={(next) => {
              if (path) onChangeData(path, next);
            }}
            placeholder={label}
            placeholderTextColor={palette.textTertiary}
            style={[
              styles.textField,
              {
                backgroundColor: palette.surfaceAlt,
                borderColor: palette.border,
                color: palette.text,
              },
            ]}
          />
        </View>
      );
    }

    case 'Slider': {
      const path = (component.value as { path?: string })?.path;
      const value = Number(nestedValue(surface, component.value as never) ?? component.min ?? 0);
      const min = component.min ?? 0;
      const max = component.max ?? 10;
      const label = String(bind(component.label) ?? '');
      const steps = Math.max(1, Math.round((max - min) / (component.step ?? 1)));
      return (
        <View style={styles.fieldGroup}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ color: palette.textSecondary, fontSize: 12 }}>{label}</Text>
            <Text style={{ color: palette.text, fontSize: 12, fontWeight: '600' }}>{value}</Text>
          </View>
          <View style={styles.sliderRow}>
            {Array.from({ length: steps + 1 }).map((_, index) => {
              const stepValue = min + index * (component.step ?? 1);
              const active = stepValue <= value;
              return (
                <Pressable
                  key={stepValue}
                  onPress={() => {
                    if (path) onChangeData(path, stepValue);
                  }}
                  style={[
                    styles.sliderDot,
                    { backgroundColor: active ? palette.primary : palette.border },
                  ]}
                />
              );
            })}
          </View>
        </View>
      );
    }

    case 'Icon': {
      // A2UI icon names are the ones a model actually emits; each maps to the
      // Lucide glyph with the same meaning instead of everything being a star.
      const name = String(component.icon ?? 'star').toLowerCase();
      const color = component.color
        ? String(bind(component.color as never) ?? component.color)
        : palette.textSecondary;
      const size = Number(component.size ?? 16);
      const Icon =
        ICONS[name] ??
        (name.includes('check')
          ? Check
          : name.includes('clock') || name.includes('time')
            ? Clock
            : name.includes('alert') || name.includes('warn')
              ? AlertCircle
              : name.includes('user')
                ? User
                : name.includes('heart')
                  ? Heart
                  : name.includes('cart')
                    ? ShoppingCart
                    : name.includes('money') || name.includes('wallet')
                      ? Wallet
                      : name.includes('calendar')
                        ? Calendar
                        : Star);
      return <Icon size={size} color={color} />;
    }

    case 'Image': {
      const uri = String(bind(component.src) ?? '');
      if (!uri) return null;
      const height = Number(component.height ?? 160);
      // Aspect ratio is honoured when both dimensions are declared, otherwise a
      // capped height keeps a portrait photo from pushing the whole card.
      const aspectRatio = component.width && component.height
        ? Number(component.width) / Number(component.height)
        : undefined;
      return (
        <Image
          source={{ uri }}
          style={[
            styles.remoteImage,
            { backgroundColor: palette.surfaceAlt },
            aspectRatio ? { aspectRatio, height: undefined } : { height },
          ]}
          resizeMode="cover"
          accessibilityLabel={String(component.alt ?? '')}
        />
      );
    }

    case 'List': {
      const template = component.template;
      if (!template) return <View style={styles.column}>{renderChildren()}</View>;
      const items = getByPointer<unknown[]>(surface.dataModel, template.dataBinding) ?? [];
      return (
        <View style={styles.column}>
          {items.map((item, index) => (
            <Node
              key={`${template.componentId}-${index}`}
              componentId={template.componentId}
              surface={surface}
              onAction={onAction}
              onChangeData={onChangeData}
              depth={depth + 1}
              itemScope={item}
            />
          ))}
        </View>
      );
    }

    case 'Tabs': {
      const ids = component.children ?? [];
      return <TabsNode ids={ids} surface={surface} onAction={onAction} onChangeData={onChangeData} depth={depth} />;
    }

    case 'Modal':
      // Rendered as an inline sheet panel rather than a floating overlay: an
      // A2UI Modal is part of the card, and hoisting it above the transcript
      // would detach it from the message that produced it.
      return (
        <A2UIModalShell palette={palette}>{renderChildren()}</A2UIModalShell>
      );

    default:
      return (
        <View style={[styles.unknown, { borderColor: palette.warningSoft }]}>
          <Text style={{ color: palette.textSecondary, fontSize: 12 }}>
            不支持的组件类型：{component.component}
          </Text>
          {renderChildren()}
        </View>
      );
  }
});

function TabsNode({
  ids,
  surface,
  onAction,
  onChangeData,
  depth,
}: {
  ids: string[];
  surface: A2UISurface;
  onAction: (name: string, context: Record<string, unknown>) => void;
  onChangeData: (path: string, value: unknown) => void;
  depth: number;
}) {
  const palette = useFlatPalette();
  const [activeIndex, setActiveIndex] = useState(0);
  const labels = ids.map((id) => {
    const component = surface.componentsMap[id];
    return String(resolveBinding(surface.dataModel, component?.label ?? component?.text) ?? id);
  });

  return (
    <View style={{ gap: 10 }}>
      <View style={[styles.tabsBar, { backgroundColor: palette.surfaceAlt }]}>
        {ids.map((id, index) => {
          const active = index === activeIndex;
          return (
            <Pressable
              key={id}
              onPress={() => setActiveIndex(index)}
              style={[styles.tabItem, active && { backgroundColor: palette.surface }]}>
              <Text
                style={{
                  color: active ? palette.text : palette.textSecondary,
                  fontSize: 12.5,
                  fontWeight: '600',
                }}>
                {labels[index]}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {ids[activeIndex] ? (
        <Node
          componentId={ids[activeIndex]}
          surface={surface}
          onAction={onAction}
          onChangeData={onChangeData}
          depth={depth + 1}
        />
      ) : null}
    </View>
  );
}

export function A2UICatalog({
  surface,
  onAction,
  onChangeData,
}: {
  surface: A2UISurface;
  onAction: (actionName: string, context: Record<string, unknown>) => void;
  onChangeData: (path: string, value: unknown) => void;
}) {
  return (
    <MotiView
      from={{ opacity: 0, translateY: 8 }}
      animate={{ opacity: 1, translateY: 0 }}
      transition={MotionPresets.springSmooth}>
      <Node
        componentId={surface.rootId}
        surface={surface}
        onAction={onAction}
        onChangeData={onChangeData}
      />
    </MotiView>
  );
}

/**
 * Sheet-styled container for A2UI Modal components.
 *
 * Mirrors @gorhom/bottom-sheet's surface treatment (handle, rounded top, dimmed
 * body) without mounting a real portal: the transcript is a virtualised list, so
 * a modal that outlives its row is worse than one that scrolls with it.
 */
function A2UIModalShell({
  children,
  palette,
}: {
  children: React.ReactNode;
  palette: ReturnType<typeof useFlatPalette>;
}) {
  const [expanded, setExpanded] = useState(true);
  return (
    <View
      style={[
        styles.modalShell,
        { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
      ]}>
      <Pressable
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          setExpanded((value) => !value);
        }}
        style={styles.modalHandleRow}>
        <View style={[styles.modalHandle, { backgroundColor: palette.borderStrong }]} />
        <Text style={{ color: palette.textTertiary, fontSize: 11 }}>
          {expanded ? '收起' : '展开'}
        </Text>
        <MotiView
          animate={{ rotate: expanded ? '0deg' : '180deg' }}
          transition={MotionPresets.springSmooth}>
          <ChevronDown size={14} color={palette.textTertiary} />
        </MotiView>
      </Pressable>
      {expanded ? <View style={styles.modalBody}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  modalShell: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    paddingTop: 6,
    paddingBottom: 10,
    paddingHorizontal: 12,
    gap: 6,
  },
  modalHandleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modalHandle: { width: 36, height: 4, borderRadius: 2 },
  modalBody: { gap: 8 },
  column: { gap: 10 },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  card: { borderWidth: 1, borderRadius: FlatRadii.card, padding: 14, gap: 12 },
  divider: { height: 1, width: '100%' },
  button: {
    flex: 1,
    minHeight: 40,
    borderRadius: FlatRadii.control,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fieldGroup: { gap: 6 },
  chip: { borderRadius: FlatRadii.pill, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 7 },
  textField: {
    borderWidth: 1,
    borderRadius: FlatRadii.control,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  sliderRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  sliderDot: { flex: 1, height: 8, borderRadius: 4 },
  remoteImage: { width: '100%', borderRadius: 12 },
  imagePlaceholder: { height: 80, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  tabsBar: { flexDirection: 'row', borderRadius: FlatRadii.pill, padding: 3, gap: 2 },
  tabItem: { flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: FlatRadii.pill },
  unknown: { borderWidth: 1, borderRadius: 12, padding: 10, gap: 8 },
});
