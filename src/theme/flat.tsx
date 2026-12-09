import { createContext, useContext } from 'react';

export const FlatPalette = {
  light: {
    canvas: '#FFFFFF',
    surface: '#FFFFFF',
    surfaceAlt: '#F6F7F9',
    bubbleUser: '#0064E0',
    bubbleUserText: '#FFFFFF',
    // Cool grey on the white canvas: enough separation to read as a bubble,
    // no border — three layers of grey was what made the screen feel muddy.
    bubbleAgent: '#F3F5F8',
    bubbleAgentText: '#111318',
    text: '#111318',
    textSecondary: '#5B6270',
    textTertiary: '#7A8394',
    border: '#EAECEF',
    borderStrong: '#D4D8DF',
    primary: '#0064E0',
    primaryPressed: '#0052CC',
    primarySoft: '#EBF3FF',
    success: '#0F9D6E',
    successSoft: '#E8F7F1',
    warning: '#C97A00',
    warningSoft: '#FEF4E2',
    danger: '#D92D20',
    tabActive: '#EBF3FF',
    /** Floating composer: frosted white pill over the scrolling transcript. */
    glassFill: 'rgba(255,255,255,0.78)',
    glassBorder: 'rgba(255,255,255,0.95)',
    glassRim: 'rgba(15,23,42,0.06)',
    glassShadow: '#0F172A',
    /** Bottom fade so messages dissolve under the composer instead of clipping. */
    fadeTo: 'rgba(255,255,255,0.92)',
  },
  dark: {
    canvas: '#0B0C0F',
    surface: '#13161D',
    surfaceAlt: '#1D212C',
    bubbleUser: '#3B82F6',
    bubbleUserText: '#FFFFFF',
    bubbleAgent: '#1D212C',
    bubbleAgentText: '#F3F5F8',
    text: '#F3F5F8',
    textSecondary: '#A1A9B8',
    textTertiary: '#7A8394',
    border: '#252A36',
    borderStrong: '#373F50',
    primary: '#3B82F6',
    primaryPressed: '#2563EB',
    primarySoft: '#172554',
    success: '#34D399',
    successSoft: 'rgba(16, 185, 129, 0.14)',
    warning: '#FBBF24',
    warningSoft: 'rgba(245, 158, 11, 0.16)',
    danger: '#F87171',
    tabActive: '#172554',
    glassFill: 'rgba(24,27,34,0.72)',
    glassBorder: 'rgba(255,255,255,0.12)',
    glassRim: 'rgba(255,255,255,0.08)',
    glassShadow: '#000000',
    fadeTo: 'rgba(11,12,15,0.92)',
  },
} as const;

export type FlatColorScheme = {
  [K in keyof typeof FlatPalette.light]: string;
};

const PaletteContext = createContext<FlatColorScheme>(FlatPalette.light);

export function FlatThemeProvider({
  scheme,
  children,
}: {
  scheme: 'light' | 'dark';
  children: React.ReactNode;
}) {
  return (
    <PaletteContext.Provider value={FlatPalette[scheme]}>{children}</PaletteContext.Provider>
  );
}

export function useFlatPalette(): FlatColorScheme {
  return useContext(PaletteContext);
}

export const FlatRadii = {
  card: 18,
  bubble: 18,
  pill: 999,
  control: 12,
} as const;
