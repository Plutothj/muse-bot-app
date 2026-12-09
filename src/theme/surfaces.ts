import { StyleSheet, type TextStyle, type ViewStyle } from 'react-native';

/**
 * Apple 级视觉基元（见 docs/apple_grade_ui_polish_spec.md §1）。
 *
 * 三条铁律：
 *  1. 边框一律 0.5px 发丝线 + 极低透明度的冷灰，绝不画 1px 灰框；
 *  2. 景深靠大半径低透明度弥散阴影，不靠边框；
 *  3. Android 全局 includeFontPadding: false，否则中文字形上下偏位。
 */

/** 发丝描边颜色：Light 冷灰 7%，Dark 冷白 10%。 */
export const Hairline = {
  light: 'rgba(15, 23, 42, 0.07)',
  dark: 'rgba(255, 255, 255, 0.10)',
} as const;

/** 大半径低透明度柔和漂浮影。 */
export const FloatShadow = {
  light: {
    shadowColor: '#0F172A',
    shadowOpacity: 0.06,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  dark: {
    shadowColor: '#000000',
    shadowOpacity: 0.4,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
} as const;

/** 贴地小阴影，用于悬浮胶囊这类“离纸面很近”的元素。 */
export const NearShadow = {
  light: {
    shadowColor: '#0F172A',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  dark: {
    shadowColor: '#000000',
    shadowOpacity: 0.35,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
} as const;

/** 卡片容器：纯白 / 发丝描边 / 大圆角 / 弥散影。 */
export function cardShell(scheme: 'light' | 'dark', background: string): ViewStyle {
  return {
    backgroundColor: background,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Hairline[scheme],
    borderRadius: 20,
    ...FloatShadow[scheme],
  };
}

/** 中文正文：15.5 / 23.5，行高留足呼吸。 */
export const BodyText: TextStyle = {
  fontSize: 15.5,
  lineHeight: 23.5,
  includeFontPadding: false,
};

/** 金额、倒计时、百分比强制等宽数字。 */
export const TabularNums: TextStyle = {
  fontVariant: ['tabular-nums'],
};

/** Android 上所有文本都应关掉字体额外留白。 */
export const TightText: TextStyle = {
  includeFontPadding: false,
};

/** 顶部栏几何：insets.top + 8 的内容内边距，外加 10 的底边。 */
export const HeaderMetrics = {
  contentPaddingTop: 8,
  contentPaddingBottom: 10,
  minRowHeight: 52,
} as const;

/** 底部输入框几何。 */
export const ComposerMetrics = {
  horizontalMargin: 14,
  bottomGap: 10,
  fadeHeight: 110,
  /**
   * The composer now sits in normal flow below the list rather than floating
   * over it, so the list only needs a small breathing gap — the old 104px
   * reserved space for a floating composer and now renders as dead scroll room.
   */
  listPaddingBottom: 16,
  radius: 28,
} as const;
