import { Text, type TextProps } from 'react-native';

/**
 * Text with a per-semantic font-scale ceiling.
 *
 * Android users routinely run 120-150% system font size. Without a ceiling the
 * header status line, pill buttons and tab labels wrap or clip, because those
 * elements have a fixed one-line budget. Body copy keeps a generous 1.35 so
 * accessibility is not sacrificed.
 *
 * Rule of thumb encoded here: the smaller the element, the tighter the ceiling.
 */
export type MuseTextVariant = 'body' | 'title' | 'chrome' | 'control';

const MAX_FONT_SCALE: Record<MuseTextVariant, number> = {
  body: 1.35,
  title: 1.25,
  chrome: 1.15,
  control: 1.1,
};

export interface MuseTextProps extends TextProps {
  variant?: MuseTextVariant;
}

export function MuseText({
  variant = 'body',
  maxFontSizeMultiplier,
  allowFontScaling = true,
  ...rest
}: MuseTextProps) {
  return (
    <Text
      allowFontScaling={allowFontScaling}
      maxFontSizeMultiplier={maxFontSizeMultiplier ?? MAX_FONT_SCALE[variant]}
      {...rest}
    />
  );
}
