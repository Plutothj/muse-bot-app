import { router, useNavigation } from 'expo-router';
import { MessageCircle, PanelLeft } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useFlatPalette } from '@/src/theme/flat';

/**
 * Compact header for non-chat drawer screens.
 * Left: drawer entry. Right: one-tap jump back to the main chat.
 */
export function DrawerPageHeader({ title }: { title?: string }) {
  const palette = useFlatPalette();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();

  return (
    <View style={[styles.header, { paddingTop: insets.top + 8, borderBottomColor: palette.border }]}>
      <Pressable
        accessibilityLabel="打开导航"
        onPress={() => navigation.openDrawer?.()}
        style={[styles.iconButton, { backgroundColor: palette.surfaceAlt }]}>
        <PanelLeft size={19} color={palette.textSecondary} />
      </Pressable>

      <View style={styles.spacer} />

      <Pressable
        accessibilityLabel="回到对话"
        onPress={() => router.navigate('/' as never)}
        style={[styles.iconButton, { backgroundColor: palette.primarySoft }]}>
        <MessageCircle size={18} color={palette.primary} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  spacer: { flex: 1 },
  iconButton: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
