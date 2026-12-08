import { memo, useMemo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useMarkdown, type MarkedStyles } from 'react-native-marked';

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
      backgroundColor: palette.surfaceAlt,
      fontFamily: mono,
    },
    code: {
      backgroundColor: palette.surfaceAlt,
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

export const MarkdownBody = memo(function MarkdownBody({
  text,
  palette,
}: {
  text: string;
  palette: FlatColorScheme;
}) {
  const styles = useMemo(() => buildStyles(palette), [palette]);
  // Non-selectable on purpose: RN's Text selection turns every scroll gesture
  // that starts on a bubble into a long-press drag, leaving grey highlight
  // bands across paragraphs. Copy happens through the message menu instead.
  const nodes = useMarkdown(text, { styles, selectable: false });
  return <View>{nodes}</View>;
});
