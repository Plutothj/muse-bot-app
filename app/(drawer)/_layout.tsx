import { Drawer } from 'expo-router/drawer';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { CustomDrawerContent } from '@/src/components/navigation/CustomDrawerContent';
import { useWindowClass } from '@/src/hooks/useWindowClass';
import { useFlatPalette } from '@/src/theme/flat';

export default function DrawerLayout() {
  const palette = useFlatPalette();
  // A tablet in landscape gets a permanent drawer; a landscape phone does not,
  // because its height cannot spare the column (see useWindowClass).
  const { usePermanentDrawer, width } = useWindowClass();

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Drawer
        drawerContent={(props) => <CustomDrawerContent {...props} />}
        screenOptions={{
          headerShown: false,
          sceneStyle: { backgroundColor: palette.canvas },
          drawerType: usePermanentDrawer ? 'permanent' : 'slide',
          swipeEdgeWidth: usePermanentDrawer ? 0 : 64,
          overlayColor: 'rgba(11,12,15,0.44)',
          drawerStyle: usePermanentDrawer
            ? { width: 304, backgroundColor: palette.canvas }
            : {
                width: 304,
                // Never wider than the phone can afford; a drawer that covers the
                // whole screen is a page, not a drawer.
                maxWidth: Math.min(320, width * 0.86),
                backgroundColor: palette.canvas,
              },
        }}>
        <Drawer.Screen name="index" options={{ title: '主对话' }} />
        <Drawer.Screen name="ideas" options={{ title: '想法' }} />
        <Drawer.Screen name="goals" options={{ title: '目标' }} />
        <Drawer.Screen name="workflows" options={{ title: '自动化' }} />
        <Drawer.Screen name="feed" options={{ title: '简报' }} />
        <Drawer.Screen name="library" options={{ title: '资产库' }} />
      </Drawer>
    </GestureHandlerRootView>
  );
}
