import { useMemo } from 'react';
import { useWindowDimensions } from 'react-native';

/**
 * Window size classification, aligned with Material 3 window size classes.
 *
 * Every layout decision in the app reads these values. Scattering `width > 700`
 * checks through components was how the chat screen ended up with a fixed 86%
 * bubble on a tablet and a squeezed one in split-screen.
 */
export type WindowSizeClass = 'compact' | 'medium' | 'expanded';

export interface WindowLayoutMetrics {
  width: number;
  height: number;
  widthClass: WindowSizeClass;
  heightClass: WindowSizeClass;
  /** Only a wide *and* tall window gets a permanent drawer. */
  usePermanentDrawer: boolean;
  /** Max readable width for chat and forms. */
  contentMaxWidth: number | '100%';
  /** Column count for card lists (Goals / Ideas / Workflows). */
  gridColumns: 1 | 2 | 3;
  /** Max width for modals and bottom sheets. */
  sheetMaxWidth: number | '100%';
  /** Horizontal page padding. */
  horizontalPadding: number;
  /** True for a landscape phone: tighten vertical spacing. */
  isCompactHeight: boolean;
}

export function useWindowClass(): WindowLayoutMetrics {
  const { width, height } = useWindowDimensions();

  return useMemo(() => {
    const widthClass: WindowSizeClass =
      width >= 840 ? 'expanded' : width >= 600 ? 'medium' : 'compact';
    const heightClass: WindowSizeClass =
      height >= 900 ? 'expanded' : height >= 480 ? 'medium' : 'compact';

    const isCompactHeight = heightClass === 'compact';
    // A landscape phone is 800+ wide but only ~400 tall; giving it a permanent
    // drawer would leave no room for the transcript.
    const usePermanentDrawer = widthClass === 'expanded' && !isCompactHeight;

    return {
      width,
      height,
      widthClass,
      heightClass,
      usePermanentDrawer,
      contentMaxWidth: widthClass === 'compact' ? '100%' : 680,
      gridColumns: widthClass === 'expanded' ? 3 : widthClass === 'medium' ? 2 : 1,
      sheetMaxWidth: widthClass === 'compact' ? '100%' : 520,
      horizontalPadding: widthClass === 'compact' ? 16 : 24,
      isCompactHeight,
    };
  }, [width, height]);
}
