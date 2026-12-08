import { createContext, useContext } from 'react';

export const FlatPalette = {
  light: {
    canvas: '#FFFFFF',
    surface: '#FFFFFF',
    surfaceAlt: '#F5F6F8',
    bubbleUser: '#0A6BFF',
    bubbleUserText: '#FFFFFF',
    bubbleAgent: '#F5F6F8',
    bubbleAgentText: '#111318',
    text: '#111318',
    textSecondary: '#6B7280',
    textTertiary: '#9AA0AA',
    border: '#E9EBEF',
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
