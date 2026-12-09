import { Stack } from 'expo-router';

export default function SettingsLayout() {
  return (
    <Stack screenOptions={{ headerShown: true, headerBackTitle: '返回' }}>
      <Stack.Screen name="index" options={{ title: '设置' }} />
      <Stack.Screen name="connectors" options={{ title: '应用互联' }} />
      <Stack.Screen name="memory" options={{ title: '记忆中心' }} />
      <Stack.Screen name="proactivity" options={{ title: '主动性' }} />
      <Stack.Screen name="sensing" options={{ title: '感知与上下文' }} />
      <Stack.Screen name="android-permissions" options={{ title: 'Android 权限' }} />
      <Stack.Screen name="diagnostics" options={{ title: '诊断日志' }} />
      <Stack.Screen name="server" options={{ title: '服务端连接' }} />
    </Stack>
  );
}
