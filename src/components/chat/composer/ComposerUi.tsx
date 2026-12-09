import { createContext, useContext, useMemo, useRef, type ComponentRef, type RefObject } from 'react';
import type { View } from 'react-native';

/** The view instance type for the transcript container (New Architecture). */
type BlurTargetInstance = ComponentRef<typeof View>;
import { create } from 'zustand';

type ComposerUiState = {
  keyboardVisible: boolean;
  composerFocused: boolean;
  dictating: boolean;
  attachOpen: boolean;
  slashOpen: boolean;
  sideChatOpen: boolean;
  setKeyboardVisible: (value: boolean) => void;
  setComposerFocused: (value: boolean) => void;
  setDictating: (value: boolean) => void;
  setAttachOpen: (value: boolean) => void;
  setSlashOpen: (value: boolean) => void;
  setSideChatOpen: (value: boolean) => void;
};

const useStore = create<ComposerUiState>((set) => ({
  keyboardVisible: false,
  composerFocused: false,
  dictating: false,
  attachOpen: false,
  slashOpen: false,
  sideChatOpen: false,
  setKeyboardVisible: (keyboardVisible) => set({ keyboardVisible }),
  setComposerFocused: (composerFocused) => set({ composerFocused }),
  setDictating: (dictating) => set({ dictating }),
  setAttachOpen: (attachOpen) => set({ attachOpen }),
  setSlashOpen: (slashOpen) => set({ slashOpen }),
  setSideChatOpen: (sideChatOpen) => set({ sideChatOpen }),
}));

export function useComposerUi() {
  const keyboardVisible = useStore((s) => s.keyboardVisible);
  const composerFocused = useStore((s) => s.composerFocused);
  const dictating = useStore((s) => s.dictating);
  const attachOpen = useStore((s) => s.attachOpen);
  const slashOpen = useStore((s) => s.slashOpen);
  const sideChatOpen = useStore((s) => s.sideChatOpen);

  return {
    keyboardVisible,
    composerFocused,
    dictating,
    attachOpen,
    slashOpen,
    sideChatOpen,
    tabBarHidden:
      keyboardVisible || composerFocused || dictating || attachOpen || slashOpen || sideChatOpen,
    setKeyboardVisible: useStore.getState().setKeyboardVisible,
    setComposerFocused: useStore.getState().setComposerFocused,
    setDictating: useStore.getState().setDictating,
    setAttachOpen: useStore.getState().setAttachOpen,
    setSlashOpen: useStore.getState().setSlashOpen,
    setSideChatOpen: useStore.getState().setSideChatOpen,
  };
}

/**
 * Narrow subscription for surfaces (the orb) that only care about whether the
 * user is composing. Using `useComposerUi` there would re-render on keyboard,
 * attach-sheet and dictation changes too.
 */
export function useComposerFocused(): boolean {
  return useStore((s) => s.composerFocused);
}

/**
 * Carries the ref of the BlurTargetView that the composer's BlurView samples.
 *
 * expo-blur on Android needs an explicit `blurTarget` ref; without one it logs
 * a warning and silently falls back to no blur at all. The chat screen wraps
 * its transcript in <BlurTargetView> and publishes the ref here.
 */
const BlurTargetContext = createContext<RefObject<BlurTargetInstance | null> | null>(null);

export function useComposerBlurTarget(): RefObject<BlurTargetInstance | null> | null {
  return useContext(BlurTargetContext);
}

export function ComposerUiProvider({ children }: { children: React.ReactNode }) {
  const blurTargetRef = useRef<BlurTargetInstance | null>(null);
  const value = useMemo(() => blurTargetRef, []);
  return <BlurTargetContext.Provider value={value}>{children}</BlurTargetContext.Provider>;
}

export const LayoutMetrics = {
  TAB_BAR_HEIGHT: 56,
  TAB_BAR_BOTTOM_GAP: 10,
  COMPOSER_GAP: 10,
  COMPOSER_MIN_HEIGHT: 48,
  COMPOSER_BOTTOM_WITH_TAB_BAR: 76,
  COMPOSER_BOTTOM_WITH_KEYBOARD: 8,
} as const;
