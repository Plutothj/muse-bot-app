import { createContext, useContext } from 'react';

export const FlatPalette = {
  light: {
    canvas: '#FFFFFF',
    surface: '#FFFFFF',
    surfaceAlt: '#F3F5F8',
    bubbleUser: '#0A6BFF',
    bubbleUserText: '#FFFFFF',
    // Cool grey on the white canvas: enough separation to read as a bubble,
    // no border — three layers of grey was what made the screen feel muddy.
    bubbleAgent: '#F3F5F8',
    bubbleAgentText: '#111318',
    text: '#111318',
    textSecondary: '#6B7280',
    textTertiary: '#9AA0AA',
    border: '#EAECEF',
    borderStrong: '#D7DAE0',
    primary: '#0A6BFF',
    primaryPressed: '#0052CC',
    primarySoft: '#EAF1FF',
    success: '#10B981',
    successSoft: '#E7F8F1',
    warning: '#F5A524',
    warningSoft: '#FFF4E0',
    danger: '#E5484D',
    tabActive: '#EAF1FF',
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
    surface: '#15171C',
    surfaceAlt: '#1D2027',
    bubbleUser: '#2C7DFF',
    bubbleUserText: '#FFFFFF',
    bubbleAgent: '#1D2027',
    bubbleAgentText: '#F2F4F7',
    text: '#F2F4F7',
    textSecondary: '#9BA1AC',
    textTertiary: '#6B7280',
    border: '#24272F',
    borderStrong: '#343843',
    primary: '#2C7DFF',
    primaryPressed: '#1B6BEF',
    primarySoft: '#15233A',
    success: '#34D399',
    successSoft: '#12291F',
    warning: '#FBBF24',
    warningSoft: '#2A2113',
    danger: '#F87171',
    tabActive: '#15233A',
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
