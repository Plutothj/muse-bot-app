import { Drawer } from 'expo-router/drawer';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { CustomDrawerContent } from '@/src/components/navigation/CustomDrawerContent';
import { useFlatPalette } from '@/src/theme/flat';

export default function DrawerLayout() {
  const palette = useFlatPalette();

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Drawer
        drawerContent={(props) => <CustomDrawerContent {...props} />}
        screenOptions={{
          headerShown: false,
          drawerType: 'slide',
          swipeEdgeWidth: 64,
          overlayColor: 'rgba(11,12,15,0.32)',
          drawerStyle: {
            width: '82%',
            maxWidth: 320,
            backgroundColor: palette.surfaceAlt,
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
