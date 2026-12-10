import { router, useNavigation } from 'expo-router';
import { Activity, ChevronLeft, Menu, MessageCircle } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewProps,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Animated, {
  SlideInDown,
  SlideOutDown,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';

import { useColorScheme } from '@/components/useColorScheme';
import { useSheetBus } from '@/src/components/sheets/sheetBus';
import { Colors, Page, Radius, Typography, type Palette } from '@/src/theme/tokens';

// Re-exported so screens can import every design token they need from one place.
export { Typography };

/**
 * Spec primitives — the exact vocabulary of the Muse UI prototype.
 *
 * Every screen is built from these, so the type scale, hairline dividers and
 * spacing cannot drift page by page.
 */

export function useSpecPalette(): Palette {
  return Colors[useColorScheme()];
}

export const hairline = StyleSheet.hairlineWidth;

/* ------------------------------------------------------------------ */
/* Page shell & header                                                 */
/* ------------------------------------------------------------------ */

type HeaderProps = {
  /** `menu` opens the drawer; `back` pops; a function runs instead. */
  left?: 'menu' | 'back' | (() => void);
  /** Compact 16px title shown in the bar (only subpages use it). */
  title?: string;
  /** Replaces the default activity + side-chat actions. */
  right?: React.ReactNode;
  bordered?: boolean;
  /** Hides the quick "返回对话" button when a screen already handles returning itself. */
  hideBackToChat?: boolean;
};

export function PageHeader({ left = 'menu', title, right, bordered, hideBackToChat }: HeaderProps) {
  const palette = useSpecPalette();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const sheets = useSheetBus();
  const [backPressed, setBackPressed] = useState(false);

  const onLeft = useCallback(() => {
    if (typeof left === 'function') {
      left();
      return;
    }
    if (left === 'back') {
      if (router.canGoBack()) router.back();
      else router.navigate('/' as never);
      return;
    }
    // Permanent drawers have no close; openDrawer is a no-op there.
    navigation.openDrawer?.();
  }, [left, navigation]);

  const goHomeChat = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (router.canDismiss()) {
      router.dismissAll();
    }
    router.navigate('/' as never);
  }, []);

  const backToChatChip = !hideBackToChat ? (
    <Pressable
      testID="header-back-to-chat"
      accessibilityRole="button"
      accessibilityLabel="返回对话"
      onPress={goHomeChat}
      onPressIn={() => setBackPressed(true)}
      onPressOut={() => setBackPressed(false)}
      style={[
        styles.backToChatChip,
        { backgroundColor: backPressed ? palette.bgSubtle : palette.accentSoft },
      ]}>
      <MessageCircle size={13.5} color={palette.accentPrimary} strokeWidth={2.2} />
      <Text numberOfLines={1} style={{ fontSize: 12.5, fontWeight: '600', color: palette.accentPrimary }}>
        返回对话
      </Text>
    </Pressable>
  ) : null;

  return (
    <View
      style={[
        styles.header,
        {
          paddingTop: insets.top + 8,
          backgroundColor: palette.bgCanvas,
          borderBottomColor: bordered ? palette.borderSubtle : 'transparent',
        },
      ]}>
      <View style={styles.headerLeft}>
        {left === 'menu' ? (
          <IconButton onPress={onLeft} accessibilityLabel="打开导航" testID="drawer-open-btn">
            <Menu size={20} color={palette.textPrimary} strokeWidth={2} />
          </IconButton>
        ) : backToChatChip ?? (
          <IconButton onPress={onLeft} accessibilityLabel="返回" testID="header-back-btn">
            <ChevronLeft size={20} color={palette.textPrimary} strokeWidth={2} />
          </IconButton>
        )}
        {title ? (
          <Text style={{ fontSize: 16, fontWeight: '600', color: palette.textPrimary }} numberOfLines={1}>
            {title}
          </Text>
        ) : null}
      </View>

      <View style={styles.headerRight}>
        {right === undefined ? (
          <>
            <IconButton
              onPress={sheets.openActivity}
              accessibilityLabel="活动控制台"
              testID="header-activity">
              <Activity size={19} color={palette.textPrimary} strokeWidth={2} />
            </IconButton>
            {left !== 'menu' ? null : (
              <IconButton
                onPress={sheets.openSideChat}
                accessibilityLabel="侧边快聊"
                testID="header-side-chat">
                <MessageCircle size={19} color={palette.textPrimary} strokeWidth={2} />
              </IconButton>
            )}
          </>
        ) : (
          right
        )}
      </View>
    </View>
  );
}

export function IconButton({
  children,
  onPress,
  accessibilityLabel,
  testID,
  style,
}: {
  children: React.ReactNode;
  onPress?: () => void;
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const palette = useSpecPalette();
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={[
        styles.iconButton,
        pressed && { backgroundColor: palette.bgSubtle },
        style,
      ]}>
      {children}
    </Pressable>
  );
}

type SpecPageProps = {
  header?: HeaderProps;
  title?: string;
  subtitle?: string;
  /** Optional right-side action in the title row (e.g. 新建). */
  titleAction?: React.ReactNode;
  children: React.ReactNode;
  contentContainerStyle?: StyleProp<ViewStyle>;
  scrollProps?: Omit<ScrollViewProps, 'contentContainerStyle' | 'children'>;
  /** Pinned above the scroll view (e.g. a bottom action area). */
  footer?: React.ReactNode;
};

/**
 * Screen scaffold: fixed header, 18px gutter, 18px section rhythm.
 */
export function SpecPage({
  header,
  title,
  subtitle,
  titleAction,
  children,
  contentContainerStyle,
  scrollProps,
  footer,
}: SpecPageProps) {
  const palette = useSpecPalette();
  return (
    <View style={{ flex: 1, backgroundColor: palette.bgCanvas }}>
      <PageHeader {...header} />
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[styles.pageBody, contentContainerStyle]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        {...scrollProps}>
        {title ? (
          <View style={styles.titleRow}>
            <View style={{ flex: 1 }}>
              <Text style={[Typography.pageTitle, { color: palette.textPrimary }]}>{title}</Text>
              {subtitle ? (
                <Text style={[Typography.caption, styles.subtitle, { color: palette.textSecondary }]}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
            {titleAction}
          </View>
        ) : null}
        {children}
      </ScrollView>
      {footer}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Segmented control                                                   */
/* ------------------------------------------------------------------ */

export function Segmented<T extends string>({
  items,
  value,
  onChange,
  style,
}: {
  items: ReadonlyArray<{ key: T; label: string; testID?: string }>;
  value: T | null;
  onChange: (key: T) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const palette = useSpecPalette();
  return (
    <View
      style={[
        styles.segmented,
        { backgroundColor: palette.bgSubtle },
        style,
      ]}>
      {items.map((item) => {
        const active = item.key === value;
        return (
          <Pressable
            key={item.key}
            testID={item.testID}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => {
              if (item.key === value) return;
              Haptics.selectionAsync();
              onChange(item.key);
            }}
            style={[
              styles.segment,
              active && {
                backgroundColor: palette.bgCanvas,
                shadowColor: '#111318',
                shadowOpacity: 0.08,
                shadowRadius: 3,
                shadowOffset: { width: 0, height: 1 },
                elevation: 1,
              },
            ]}>
            <Text
              numberOfLines={1}
              style={{
                fontSize: 13,
                fontWeight: active ? '600' : '500',
                color: active ? palette.textPrimary : palette.textSecondary,
              }}>
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Lists                                                               */
/* ------------------------------------------------------------------ */

export function ListRow({
  title,
  description,
  value,
  right,
  onPress,
  last,
  alignTop,
  titleStyle,
  style,
  children,
}: {
  title?: string;
  description?: string;
  value?: string;
  right?: React.ReactNode;
  onPress?: () => void;
  last?: boolean;
  alignTop?: boolean;
  titleStyle?: StyleProp<TextStyle>;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}) {
  const palette = useSpecPalette();
  const [pressed, setPressed] = useState(false);

  const body = (
    <>
      <View style={styles.rowMain}>
        {children ?? (
          <>
            {title ? (
              <Text
                style={[
                  Typography.rowTitle,
                  { color: palette.textPrimary },
                  titleStyle,
                ]}>
                {title}
              </Text>
            ) : null}
            {description ? (
              <Text style={[Typography.caption, { color: palette.textSecondary, marginTop: 2 }]}>
                {description}
              </Text>
            ) : null}
          </>
        )}
      </View>
      {right ??
        (value ? (
          <Text style={[Typography.caption, { color: palette.textSecondary, fontWeight: '500' }]}>
            {value}
          </Text>
        ) : null)}
    </>
  );

  const rowStyle: StyleProp<ViewStyle> = [
    styles.row,
    alignTop && { alignItems: 'flex-start' },
    !last && { borderBottomWidth: hairline, borderBottomColor: palette.borderSubtle },
    onPress && pressed && { opacity: 0.6 },
    style,
  ];

  if (!onPress) {
    return <View style={rowStyle}>{body}</View>;
  }
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress();
      }}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={rowStyle}>
      {body}
    </Pressable>
  );
}

export function ListGroup({ children }: { children: React.ReactNode }) {
  return <View>{children}</View>;
}

export function SectionHeading({ children, style }: { children: React.ReactNode; style?: StyleProp<TextStyle> }) {
  const palette = useSpecPalette();
  return (
    <Text style={[Typography.sectionTitle, { color: palette.textPrimary }, style]}>{children}</Text>
  );
}

export function SurfaceBlock({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const palette = useSpecPalette();
  return (
    <View style={[{ backgroundColor: palette.bgSubtle, borderRadius: Radius.md, padding: 14, paddingHorizontal: 16 }, style]}>
      {children}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Status & progress                                                   */
/* ------------------------------------------------------------------ */

export function StatusDot({
  tone = 'accent',
  size = 8,
}: {
  tone?: 'ok' | 'warn' | 'danger' | 'accent' | 'muted';
  size?: number;
}) {
  const palette = useSpecPalette();
  const color =
    tone === 'ok'
      ? palette.statusRunning
      : tone === 'warn'
        ? palette.statusWarning
        : tone === 'danger'
          ? palette.statusDanger
          : tone === 'muted'
            ? palette.textTertiary
            : palette.accentPrimary;
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />;
}

export function ProgressBar({
  progress,
  height = 6,
  color,
}: {
  progress: number;
  height?: number;
  color?: string;
}) {
  const palette = useSpecPalette();
  const pct = Math.max(0, Math.min(100, progress));
  return (
    <View
      style={{
        height,
        borderRadius: 99,
        backgroundColor: palette.bgSurfaceElevated,
        overflow: 'hidden',
      }}>
      <View
        style={{
          width: `${pct}%`,
          height: '100%',
          borderRadius: 99,
          backgroundColor: color ?? palette.accentPrimary,
        }}
      />
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Controls                                                            */
/* ------------------------------------------------------------------ */

export function SpecSwitch({
  value,
  onChange,
  disabled,
  accessibilityLabel,
}: {
  value: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const palette = useSpecPalette();
  const progress = useSharedValue(value ? 1 : 0);

  useEffect(() => {
    progress.value = withTiming(value ? 1 : 0, { duration: 180 });
  }, [progress, value]);

  const knob = useAnimatedStyle(() => ({
    transform: [{ translateX: progress.value * 18 }],
  }));

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => {
        if (disabled) return;
        Haptics.selectionAsync();
        onChange(!value);
      }}
      style={{
        width: 44,
        height: 26,
        borderRadius: 99,
        backgroundColor: value ? palette.accentPrimary : palette.borderStrong,
        opacity: disabled ? 0.4 : 1,
        justifyContent: 'center',
      }}>
      <Animated.View
        style={[
          {
            width: 20,
            height: 20,
            borderRadius: 10,
            marginLeft: 3,
            backgroundColor: '#FFFFFF',
            shadowColor: '#000000',
            shadowOpacity: 0.2,
            shadowRadius: 3,
            shadowOffset: { width: 0, height: 1 },
            elevation: 2,
          },
          knob,
        ]}
      />
    </Pressable>
  );
}

type ButtonTone = 'accent' | 'warning' | 'danger';

export function PrimaryButton({
  label,
  onPress,
  disabled,
  tone = 'accent',
  style,
  testID,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: ButtonTone;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const palette = useSpecPalette();
  const [pressed, setPressed] = useState(false);
  const bg =
    tone === 'warning'
      ? palette.statusWarning
      : tone === 'danger'
        ? palette.statusDanger
        : palette.accentPrimary;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      disabled={disabled}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        onPress();
      }}
      style={[
        styles.primaryButton,
        { backgroundColor: bg, opacity: disabled ? 0.45 : pressed ? 0.86 : 1 },
        style,
      ]}>
      <Text style={styles.primaryLabel}>{label}</Text>
    </Pressable>
  );
}

export function SecondaryButton({
  label,
  onPress,
  disabled,
  style,
  labelStyle,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  labelStyle?: StyleProp<TextStyle>;
}) {
  const palette = useSpecPalette();
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress();
      }}
      style={[
        styles.secondaryButton,
        { backgroundColor: palette.bgSubtle, opacity: disabled ? 0.45 : pressed ? 0.8 : 1 },
        style,
      ]}>
      <Text style={[styles.primaryLabel, { color: palette.textPrimary }, labelStyle]}>{label}</Text>
    </Pressable>
  );
}

export function TextButton({
  label,
  onPress,
  tone = 'accent',
  disabled,
  style,
}: {
  label: string;
  onPress: () => void;
  tone?: 'accent' | 'muted' | 'danger';
  disabled?: boolean;
  style?: StyleProp<TextStyle>;
}) {
  const palette = useSpecPalette();
  const [pressed, setPressed] = useState(false);
  const color =
    tone === 'danger' ? palette.statusDanger : tone === 'muted' ? palette.textSecondary : palette.accentPrimary;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      onPress={() => {
        if (disabled) return;
        Haptics.selectionAsync();
        onPress();
      }}
      hitSlop={8}
      style={{ opacity: disabled ? 0.45 : pressed ? 0.6 : 1 }}>
      <Text style={[{ fontSize: 13, fontWeight: '600', color }, style]}>{label}</Text>
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Forms                                                               */
/* ------------------------------------------------------------------ */

export function FieldLabel({ children }: { children: React.ReactNode }) {
  const palette = useSpecPalette();
  return (
    <Text style={{ fontSize: 13, fontWeight: '600', color: palette.textSecondary, marginBottom: 6 }}>
      {children}
    </Text>
  );
}

export function FieldInput({
  style,
  onFocus,
  onBlur,
  ...props
}: TextInputProps & { style?: StyleProp<TextStyle> }) {
  const palette = useSpecPalette();
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      placeholderTextColor={palette.textTertiary}
      {...props}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      style={[
        styles.input,
        {
          backgroundColor: palette.bgSubtle,
          borderColor: focused ? palette.accentPrimary : palette.borderSubtle,
          color: palette.textPrimary,
        },
        style,
      ]}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Approval frames                                                     */
/* ------------------------------------------------------------------ */

export function RiskFrameHigh({ children }: { children: React.ReactNode }) {
  const palette = useSpecPalette();
  return (
    <View
      style={{
        borderWidth: 1.5,
        borderColor: palette.statusWarning,
        backgroundColor: palette.statusWarnSoft,
        borderRadius: 14,
        padding: 12,
        paddingHorizontal: 14,
      }}>
      {children}
    </View>
  );
}

export function RiskFrameMedium({ children }: { children: React.ReactNode }) {
  const palette = useSpecPalette();
  return (
    <View style={{ backgroundColor: palette.bgSubtle, borderRadius: 14, padding: 12, paddingHorizontal: 14 }}>
      {children}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Receipt bar                                                         */
/* ------------------------------------------------------------------ */

export function UndoBar({
  visible,
  text,
  onUndo,
}: {
  visible: boolean;
  text: string;
  onUndo: () => void;
}) {
  if (!visible) return null;
  return (
    <Animated.View
      entering={SlideInDown.duration(200)}
      exiting={SlideOutDown.duration(160)}
      style={styles.undoBar}>
      <Text numberOfLines={1} style={{ flex: 1, color: '#F3F5F8', fontSize: 13 }}>
        {text}
      </Text>
      <Pressable onPress={onUndo} hitSlop={8}>
        <Text style={{ color: '#60A5FA', fontSize: 13, fontWeight: '600' }}>撤销</Text>
      </Pressable>
    </Animated.View>
  );
}

/* ------------------------------------------------------------------ */
/* Sheet helpers                                                       */
/* ------------------------------------------------------------------ */

export function sheetBackground(palette: Palette) {
  return {
    backgroundColor: palette.bgCanvas,
    borderTopLeftRadius: Radius.sheet,
    borderTopRightRadius: Radius.sheet,
  };
}

export const sheetHandle = {
  width: 38,
  height: 4,
  borderRadius: 99,
  alignSelf: 'center' as const,
  marginBottom: 14,
};

export function SheetHandle() {
  const palette = useSpecPalette();
  return (
    <View
      style={{
        width: 38,
        height: 4,
        borderRadius: 99,
        alignSelf: 'center',
        backgroundColor: palette.borderStrong,
        marginBottom: 14,
      }}
    />
  );
}

/** Kept for callers that need a stable ref to a value. */
export function useStable<T>(value: T): T {
  const ref = useRef(value);
  ref.current = value;
  return ref.current;
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingBottom: 8,
    gap: 10,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  backToChatChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pageBody: {
    paddingHorizontal: Page.gutter,
    paddingTop: 4,
    paddingBottom: Page.bottom,
    gap: Page.bodyGap,
  },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  subtitle: { marginTop: 4 },
  segmented: {
    flexDirection: 'row',
    borderRadius: 11,
    padding: 3,
    gap: 2,
  },
  segment: {
    flex: 1,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 13,
  },
  rowMain: { flex: 1, minWidth: 0 },
  primaryButton: {
    minHeight: 46,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryLabel: { color: '#FFFFFF', fontSize: 14.5, fontWeight: '600' },
  secondaryButton: {
    paddingVertical: 11,
    paddingHorizontal: 16,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    width: '100%',
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    fontSize: 14.5,
    includeFontPadding: false,
  },
  undoBar: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 26,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: '#14171F',
    borderRadius: 14,
    paddingVertical: 11,
    paddingHorizontal: 14,
    shadowColor: '#000000',
    shadowOpacity: 0.24,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 10 },
    elevation: 12,
  },
});
