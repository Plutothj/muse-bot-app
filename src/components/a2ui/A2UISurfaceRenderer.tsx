import { StyleSheet, Text, View } from 'react-native';

import { apiFetch } from '@/src/api/http';
import { useMuseStore } from '@/src/store/useMuseStore';
import { useFlatPalette } from '@/src/theme/flat';
import { A2UICatalog } from './catalog';
import { useA2UIStore } from './useA2UIStore';

/**
 * Interactive A2UI card.
 *
 * Button presses are posted to the cloud so the agent learns what the user did
 * and can react. Without this the cards rendered but were dead: `onAction` had
 * no implementation and nothing ever left the device.
 */
export function A2UISurfaceRenderer({
  surfaceId,
  onAction,
  payload,
}: {
  surfaceId?: string;
  onAction?: (actionName: string, context: Record<string, unknown>) => void;
  payload?: unknown;
}) {
  const palette = useFlatPalette();
  const surfaces = useA2UIStore((state) => state.surfaces);
  const setDataValue = useA2UIStore((state) => state.setDataValue);
  const activeThreadId = useMuseStore((state) => state.activeThreadId);

  const resolvedId = surfaceId ?? (typeof payload === 'object' && payload !== null && 'surfaceId' in payload ? String((payload as { surfaceId: string }).surfaceId) : undefined);
  const surface = resolvedId ? surfaces[resolvedId] : undefined;

  if (!surface) {
    return (
      <View style={[styles.fallback, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
        <Text style={{ color: palette.textSecondary, fontSize: 12 }}>卡片暂不可用</Text>
      </View>
    );
  }

  return (
    <A2UICatalog
      surface={surface}
      onAction={(name, context) => {
        // Caller-supplied handler wins so a screen can intercept (e.g. open a
        // local sheet); otherwise the action goes to the agent.
        if (onAction) {
          onAction(name, context);
          return;
        }
        void apiFetch('/v1/a2ui/actions', {
          method: 'POST',
          body: {
            threadId: activeThreadId,
            surfaceId: surface.surfaceId,
            actionName: name,
            context,
          },
        }).catch((error) => console.warn('[a2ui] action failed', error));
      }}
      onChangeData={(path, value) => setDataValue(surface.surfaceId, path, value)}
    />
  );
}

const styles = StyleSheet.create({
  fallback: { borderWidth: 1, borderRadius: 14, padding: 14 },
});
