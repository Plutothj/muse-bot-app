import { toast } from 'burnt';
import { Platform } from 'react-native';

/**
 * Native toast notifications.
 *
 * Used for transient confirmations ("已复制", "已保存") where a custom animated
 * view would just be another thing to position above the keyboard and keep out
 * of the way. The undo affordance in Ideas stays custom on purpose: burnt's
 * action button is iOS-only, and an undo that disappears on Android is worse
 * than a hand-rolled bar that works on both.
 *
 * Every call is fire-and-forget and never throws — a missing toast must not be
 * able to break the action it was confirming.
 */
export type ToastTone = 'done' | 'error' | 'info';

export function showToast(message: string, tone: ToastTone = 'done'): void {
  try {
    if (Platform.OS === 'web') return;
    toast({
      title: message,
      preset: tone === 'error' ? 'error' : tone === 'info' ? 'none' : 'done',
      duration: 1.8,
      // Burnt renders its own HUD; haptics are handled by the caller so this
      // stays a pure UI call.
      haptic: 'none',
    });
  } catch {
    // Toast is cosmetic.
  }
}
