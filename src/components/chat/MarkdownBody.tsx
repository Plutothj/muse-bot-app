import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Check, Copy } from 'lucide-react-native';
import { memo, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { Renderer, useMarkdown, type MarkedStyles } from 'react-native-marked';

import type { FlatColorScheme } from '@/src/theme/flat';

/**
 * Markdown renderer for agent text.
 *
 * Uses the `useMarkdown` hook rather than the library's `Markdown` component:
 * that one wraps its output in a FlatList, which cannot be nested inside the
 * transcript's LegendList. The hook returns a plain node array we can drop into
 * the bubble.
 *
 * Styles are derived from the flat palette so the bubble keeps its own typography
 * (15.5/23.5) instead of the library's 16/24 defaults, and code blocks get the
 * surface colour instead of a hardcoded GitHub grey.
 */
function buildStyles(palette: FlatColorScheme): MarkedStyles {
  const mono = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });
  const text = {
    color: palette.bubbleAgentText,
    fontSize: 15.5,
    lineHeight: 23.5,
  } as const;
  const heading = {
    ...text,
    fontWeight: '700' as const,
    marginVertical: 2,
    // The default theme underlines every heading; the bubble reads cleaner
    // without rules between paragraphs.
    borderBottomWidth: 0,
    paddingBottom: 0,
  };

  return {
    text,
    paragraph: { paddingVertical: 1 },
    strong: { ...text, fontWeight: '700' },
    em: { ...text, fontStyle: 'italic' },
    strikethrough: { ...text, textDecorationLine: 'line-through' },
    link: { ...text, color: palette.primary, fontWeight: '500' },
    codespan: {
      ...text,
      fontSize: 14,
      backgroundColor: palette.bubbleAgentCodeBg,
      fontFamily: mono,
    },
    code: {
      backgroundColor: palette.bubbleAgentCodeBg,
      padding: 12,
      borderRadius: 12,
      minWidth: '100%',
    },
    codeText: {
      ...text,
      fontSize: 13,
      lineHeight: 20,
      fontFamily: mono,
    },
    h1: { ...heading, fontSize: 21, lineHeight: 27 },
    h2: { ...heading, fontSize: 19.5, lineHeight: 25 },
    h3: { ...heading, fontSize: 18, lineHeight: 24 },
    h4: { ...heading, fontSize: 16.5, lineHeight: 22 },
    h5: { ...heading, fontSize: 16, lineHeight: 22 },
    h6: { ...heading, fontSize: 15.5, lineHeight: 21 },
    li: text,
    list: {},
    blockquote: {
      borderLeftColor: palette.borderStrong,
      borderLeftWidth: 3,
      paddingLeft: 10,
      opacity: 1,
    },
    hr: { backgroundColor: palette.border, height: StyleSheet.hairlineWidth },
    table: { borderColor: palette.border, borderWidth: StyleSheet.hairlineWidth },
    tableRow: { borderColor: palette.border },
    tableCell: { borderColor: palette.border, padding: 6 },
  };
}

function CodeBlock({
  text,
  language,
  containerStyle,
  textStyle,
  palette,
}: {
  text: string;
  language?: string;
  containerStyle?: ViewStyle;
  textStyle?: TextStyle;
  palette: FlatColorScheme;
}) {
  const [copied, setCopied] = useState(false);

  return (
    <View
      style={[
        styles.codeWrap,
        {
          backgroundColor: palette.bubbleAgentCodeBg,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: palette.bubbleAgentBorder,
        },
      ]}>
      <View style={styles.codeHeader}>
        <Text style={[styles.codeLang, { color: palette.textTertiary }]}>
          {language?.trim() || 'text'}
        </Text>
        <Pressable
          hitSlop={8}
          onPress={() => {
            void Clipboard.setStringAsync(text);
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          }}
          style={styles.copyButton}>
          {copied ? (
            <Check size={12} color={palette.success} />
          ) : (
            <Copy size={12} color={palette.textSecondary} />
          )}
          <Text style={{ color: copied ? palette.success : palette.textSecondary, fontSize: 11 }}>
            {copied ? '已复制' : '复制'}
          </Text>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={containerStyle}>
          <Text selectable style={textStyle}>
            {text}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

/**
 * Wraps the library's default renderer so fenced code gets a language label and
 * a copy button. Everything else falls through untouched.
 */
function useRenderer(palette: FlatColorScheme) {
  return useMemo(() => {
    const base = new Renderer({ selectable: false });
    const code = base.code.bind(base);
    base.code = (text, language, containerStyle, textStyle) => (
      <CodeBlock
        key={`code-${language ?? ''}-${text.slice(0, 24)}`}
        text={text}
        language={language}
        containerStyle={containerStyle as ViewStyle | undefined}
        textStyle={textStyle as TextStyle | undefined}
        palette={palette}
      />
    );
    // Keep the reference so an unused binding never happens if the base returns
    // a node the wrapper decides to fall back to.
    void code;
    return base;
  }, [palette]);
}

export const MarkdownBody = memo(function MarkdownBody({
  text,
  palette,
}: {
  text: string;
  palette: FlatColorScheme;
}) {
  const styles = useMemo(() => buildStyles(palette), [palette]);
  const renderer = useRenderer(palette);
  // Collapse runaway blank lines from LLM output so bubbles stay compact and
  // never show huge vertical white voids.
  const normalized = useMemo(
    () =>
      text
        .replace(/\r\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim(),
    [text],
  );
  // Non-selectable on purpose: RN's Text selection turns every scroll gesture
  // that starts on a bubble into a long-press drag, leaving grey highlight
  // bands across paragraphs. Copy happens through the message menu instead.
  const nodes = useMarkdown(normalized, { styles, renderer });
  if (!normalized) return null;
  return <View>{nodes}</View>;
});

const styles = StyleSheet.create({
  // Code gets its own card: a fenced block inside a chat bubble reads better
  // with a header row (language + copy) than as a bare grey slab.
  codeWrap: { borderRadius: 10, marginVertical: 6, overflow: 'hidden' },
  codeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  codeLang: { fontSize: 11, fontWeight: '600', letterSpacing: 0.3 },
  copyButton: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
