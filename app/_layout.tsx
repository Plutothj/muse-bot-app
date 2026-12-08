import '../global.css';

import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { PortalHost } from '@rn-primitives/portal';
import { ThemeProvider } from '@react-navigation/native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';

import { useColorScheme } from '@/components/useColorScheme';
import { NAV_THEME } from '@/lib/theme';
import { AuroraBackground } from '@/src/components/AuroraBackground';
import { ComposerUiProvider } from '@/src/components/chat/composer/ComposerUi';
import { FlatThemeProvider } from '@/src/theme/flat';
import { useAgentStatusPolling } from '@/src/services/agentStatus';
import { useServerSpacesSync } from '@/src/services/useServerSpacesSync';
import { connectDeviceChannel } from '@/src/services/context/DeviceChannel';
import { dispatchDeviceTool } from '@/src/services/context/DeviceToolDispatcher';
import { dropPendingCall, takePendingCall } from '@/src/services/context/pendingDeviceCalls';
import { onApprovalAction, registerApprovalCategory } from '@/src/notifications';
import { resolveCloudApproval } from '@/src/services/context/resolveCloudApproval';
import { registerApprovalOutcomeHandler, useMuseStore } from '@/src/store/useMuseStore';

export { ErrorBoundary } from 'expo-router';

export const unstable_settings = { anchor: '(drawer)' };

export default function RootLayout() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // Server state is cached briefly and refreshed when the app returns to foreground.
            staleTime: 30_000,
            gcTime: 5 * 60_000,
            retry: (failureCount, error) => {
              const status = (error as { status?: number }).status;
              // Don't retry auth/permission errors; retry transient failures up to 2 times.
              if (status && status >= 400 && status < 500) return false;
              return failureCount < 2;
            },
            retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
            refetchOnWindowFocus: true,
            refetchOnReconnect: true,
          },
          mutations: {
            retry: 0,
          },
        },
      }),
  );
  const colorScheme = useColorScheme();

  useEffect(() => {
    registerApprovalCategory();
    connectDeviceChannel();

    // Approving a card must actually execute the cloud device call that was
    // parked when it arrived. Rejecting (or a missing call) just clears it.
    registerApprovalOutcomeHandler((approvalId, status) => {
      // The cloud tool is parked awaiting this decision; tell it either way.
      void resolveCloudApproval(approvalId, status);

      const call = takePendingCall(approvalId);
      if (!call) return;
      if (status === 'rejected') {
        dropPendingCall(approvalId);
        return;
      }
      // Re-dispatch with the confirmation bit set: the native layer refuses
      // these tools otherwise.
      void dispatchDeviceTool({ ...call, requiresUserConfirm: true });
    });

    const subscription = onApprovalAction((action) => {
      useMuseStore.getState().setApprovalStatus('a1', action === 'approve' ? 'approved' : 'rejected');
    });
    return () => subscription.remove();
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
        <QueryClientProvider client={queryClient}>
          <AppShell colorScheme={colorScheme} />
        </QueryClientProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

/**
 * Sits *inside* QueryClientProvider on purpose: the data-sync hooks below call
 * useQuery, and a hook invoked above the provider cannot see its context.
 */
function AppShell({ colorScheme }: { colorScheme: 'light' | 'dark' }) {
  useAgentStatusPolling(5000);
  // Server is the source of truth for the drawer spaces once reachable.
  useServerSpacesSync();

  return (
    <BottomSheetModalProvider>
      <ThemeProvider value={NAV_THEME[colorScheme]}>
        <FlatThemeProvider scheme={colorScheme}>
          <ComposerUiProvider>
            <AuroraBackground>
              <Stack
                screenOptions={{
                  headerShown: false,
                  contentStyle: { backgroundColor: 'transparent' },
                }}>
                <Stack.Screen name="index" options={{ headerShown: false }} />
                <Stack.Screen name="(drawer)" options={{ headerShown: false }} />
                <Stack.Screen name="settings" options={{ headerShown: false }} />
                <Stack.Screen name="(onboarding)" options={{ headerShown: false }} />
                <Stack.Screen name="modal" options={{ presentation: 'modal' }} />
                <Stack.Screen
                  name="voice"
                  options={{ headerShown: false, presentation: 'fullScreenModal' }}
                />
                <Stack.Screen
                  name="browser-takeover"
                  options={{ headerShown: false, presentation: 'fullScreenModal' }}
                />
                <Stack.Screen
                  name="artifact/[id]"
                  options={{ headerShown: false, presentation: 'modal' }}
                />
              </Stack>
            </AuroraBackground>
            <PortalHost />
            <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
          </ComposerUiProvider>
        </FlatThemeProvider>
      </ThemeProvider>
    </BottomSheetModalProvider>
  );
}
