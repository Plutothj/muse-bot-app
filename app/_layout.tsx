import '../global.css';

import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { PortalHost } from '@rn-primitives/portal';
import { ThemeProvider } from '@react-navigation/native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack, router, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';

import { useColorScheme } from '@/components/useColorScheme';
import { NAV_THEME } from '@/lib/theme';
import { AuroraBackground } from '@/src/components/AuroraBackground';
import { InAppBanner } from '@/src/components/notifications/InAppBanner';
import { UpdateReadyBanner } from '@/src/services/appUpdates';
import { LaunchOverlay } from '@/src/components/LaunchOverlay';
import { ComposerUiProvider } from '@/src/components/chat/composer/ComposerUi';
import { GlobalSheetsProvider } from '@/src/components/sheets/GlobalSheets';
import { FlatThemeProvider } from '@/src/theme/flat';
import { apiFetch, setAuthTokenProvider } from '@/src/api/http';
import { useAgentStatusPolling } from '@/src/services/agentStatus';
import { getCachedToken, loadAuthToken } from '@/src/services/authToken';
import { diagnostics } from '@/src/services/diagnostics';
import { enableNotifications } from '@/src/notifications';
import { ensureNotificationChannels } from '@/src/services/notifications/channels';
import { registerWidgets } from '@/src/widgets/register';
import { useA2UIPrune, useWidgetSync } from '@/src/widgets/useWidgetSync';
import { useServerSpacesSync } from '@/src/services/useServerSpacesSync';
import { startLocalFirst } from '@/src/services/localFirst';
import { ShareIntentProvider } from 'expo-share-intent';
import { useShareIntake } from '@/src/services/share/useShareIntake';
import { useLocalNotificationL0 } from '@/src/services/notifications/useLocalNotificationL0';
import { useLocalSmsIngest } from '@/src/services/notifications/useLocalSmsIngest';
import { useClipboardSense } from '@/src/services/context/useClipboardSense';
import { useScreenshotSense } from '@/src/services/context/useScreenshotSense';
import { startStepAccumulator } from '@/src/services/context/MotionTracker';
import { syncGeofencesFromLearnedPlaces } from '@/src/services/context/Geofencing';
import { startLocationRefresh, refreshLocationIfMoved } from '@/src/services/context/locationRefresher';
import { inspectPermission, isPermissionUsable } from '@/src/services/permissions/orchestrator';
import { useContextStore } from '@/src/store/useContextStore';
import { connectDeviceChannel } from '@/src/services/context/DeviceChannel';
import { startContextSync } from '@/src/services/context/ContextSync';
import { dispatchDeviceTool } from '@/src/services/context/DeviceToolDispatcher';
import { dropPendingCall, takePendingCall } from '@/src/services/context/pendingDeviceCalls';
import {
  registerApprovalCategory,
  subscribeNotificationResponses,
} from '@/src/notifications';
import { dismissNotification } from '@/src/services/notifications/present';
import { showToast } from '@/src/services/toast';
import {
  resumeMessage,
  startResumeOnForeground,
  stopResumeOnForeground,
} from '@/src/services/chatResume';
import {
  resolveCloudApproval,
  syncPendingApprovalsFromServer,
} from '@/src/services/context/resolveCloudApproval';
import { registerApprovalOutcomeHandler, useMuseStore } from '@/src/store/useMuseStore';
import { loadOnboarding } from '@/src/store/useOnboardingStore';

export { ErrorBoundary } from 'expo-router';

export const unstable_settings = { anchor: '(drawer)' };

// Hold the native splash until our own overlay is mounted, so the static image
// and the animated orb hand off without a flash of empty canvas in between.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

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
    // Every /v1 request is authorised from this provider. It reads a cached
    // value (warmed below) because the header builder is synchronous.
    setAuthTokenProvider(() => getCachedToken());
    // SecureStore hydration is async. The socket authenticates during its
    // upgrade, so connecting before this resolves means a guaranteed 401 and a
    // "device offline" phone on any deployment that sets BOT_API_TOKEN.
    const authReady = loadAuthToken();

    // Create the five channels before anything tries to post: a notification
    // without an existing channel falls back to a default one and loses its
    // importance/sound settings.
    void ensureNotificationChannels();
    // Register/refresh the Expo push token on every launch: registration
    // previously only happened inside the permission primer flow, so a
    // granted permission with no token meant server push silently went nowhere.
    void enableNotifications().catch(() => undefined);
    // The task handler has to be registered once per process, before Android
    // asks for a render (which can happen before any screen mounts).
    registerWidgets();
    // Best-effort: a failure here must not surface as an unhandled rejection
    // in a build where the notifications module is unavailable.
    void registerApprovalCategory().catch(() => undefined);
    void authReady.finally(() => {
      connectDeviceChannel();
      // Reconcile sensing flags with already-granted OS permissions (read-only,
      // zero dialogs), then run the first authenticated location + snapshot sync.
      void (async () => {
        try {
          const [loc, cal, mot] = await Promise.all([
            inspectPermission('location'),
            inspectPermission('calendar'),
            inspectPermission('motion'),
          ]);
          const store = useContextStore.getState();
          const patch: Partial<typeof store.settings> = {};
          if (isPermissionUsable(loc.status) && store.settings.locationPrecision === 'off') {
            patch.locationPrecision = 'exact';
          }
          if (cal.status === 'granted' && !store.settings.calendar) patch.calendar = true;
          if (mot.status === 'granted' && !store.settings.motion) patch.motion = true;
          if (Object.keys(patch).length > 0) store.setSettings(patch);
        } catch {
          // Non-fatal.
        }
        await refreshLocationIfMoved(true);
        await syncPendingApprovalsFromServer();
      })();
    });

    // Re-sync pending approvals whenever returning to foreground so any
    // approvals created while backgrounded or offline surface immediately.
    let lastAppState = AppState.currentState;
    const approvalSyncSub = AppState.addEventListener('change', (nextState) => {
      const cameActive =
        (lastAppState === 'background' || lastAppState === 'inactive') && nextState === 'active';
      lastAppState = nextState;
      if (cameActive) {
        void syncPendingApprovalsFromServer();
      }
    });

    // Global JS error capture. Without this the diagnostics console only ever
    // showed transport failures, which is the least useful half of a crash
    // report — an uncaught render error left no trace at all.
    const errorUtils = (
      globalThis as unknown as {
        ErrorUtils?: {
          getGlobalHandler?: () => (error: unknown, isFatal?: boolean) => void;
          setGlobalHandler?: (handler: (error: unknown, isFatal?: boolean) => void) => void;
        };
      }
    ).ErrorUtils;
    const previousHandler = errorUtils?.getGlobalHandler?.();
    errorUtils?.setGlobalHandler?.((error, isFatal) => {
      diagnostics.error('crash', isFatal ? '致命错误' : '未捕获异常', {
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack?.slice(0, 1500) : undefined,
      });
      previousHandler?.(error, isFatal);
    });

    // Flushes the device context queue on foreground, on a timer, and once at
    // startup for anything left over from the last session.
    const stopContextSync = startContextSync();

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

    // Unified notification-tray interaction handler (live + cold-start):
    // - approve / reject: resolves card & notifies cloud;
    // - review (high-risk tap): opens chat & focuses thread so user sees full details;
    // - chat_reply tap: opens thread & resumes the reply;
    // - snooze_30m / mute_type: tunes the cloud Silence Gate directly from the shade.
    const notificationSub = subscribeNotificationResponses({
      onApproval: ({ action, approvalId, threadId }) => {
        if (action === 'review') {
          if (threadId) useMuseStore.getState().setActiveThread(threadId);
          void syncPendingApprovalsFromServer();
          router.push('/' as never);
          return;
        }
        useMuseStore
          .getState()
          .setApprovalStatus(approvalId, action === 'approve' ? 'approved' : 'rejected');
      },
      onChatReply: ({ threadId, messageId }) => {
        if (threadId) useMuseStore.getState().setActiveThread(threadId);
        router.push('/' as never);
        if (messageId) {
          void resumeMessage(messageId).catch(() => undefined);
        }
      },
      onBriefing: () => {
        router.push('/feed' as never);
      },
      onProactive: ({ action, eventType, title, body, threadId, notificationId }) => {
        if (action === 'open') {
          if (threadId) useMuseStore.getState().setActiveThread(threadId);
          router.push('/' as never);
          return;
        }
        if (notificationId) void dismissNotification(notificationId);
        void authReady
          .finally(() =>
            apiFetch('/v1/proactive/feedback', {
              method: 'POST',
              body: { action, eventType, title, body },
              timeoutMs: 8_000,
            }),
          )
          .then(() => {
            showToast(action === 'snooze_30m' ? '已延后 30 分钟提醒' : '已减少此类主动提醒');
          })
          .catch(() => undefined);
      },
    });

    startResumeOnForeground();

    return () => {
      notificationSub.remove();
      approvalSyncSub.remove();
      stopResumeOnForeground();
      stopContextSync();
    };
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ShareIntentProvider>
      <KeyboardProvider statusBarTranslucent navigationBarTranslucent preserveEdgeToEdge>
        <QueryClientProvider client={queryClient}>
          <AppShell colorScheme={colorScheme} />
          {/* Sits above every screen so it covers the tree while boot work
              settles. It draws the same orb as the native splash, at the same
              size and position, so the native → animated hand-off is invisible
              instead of the usual static-image-snaps-to-UI jump. */}
          <LaunchGate />
        </QueryClientProvider>
      </KeyboardProvider>
      </ShareIntentProvider>
    </GestureHandlerRootView>
  );
}

/**
 * Hides the native splash as soon as React can paint, then keeps the animated
 * launch overlay up for the short while the first screen needs.
 *
 * The native splash cannot animate, so leaving it until the app is fully ready
 * would mean staring at a still image. Handing over immediately and finishing
 * with our own animated orb is the closest a managed-workflow app gets to a
 * custom launch animation.
 */
function LaunchGate() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // Let the first frame commit before dismissing the native splash, otherwise
    // there is a white gap between the two.
    const frame = requestAnimationFrame(() => {
      void SplashScreen.hideAsync().catch(() => undefined);
      // Brief beat so the orb's 01 唤醒 transition is actually seen; the boot
      // work is already running in parallel.
      setTimeout(() => setReady(true), 900);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  return <LaunchOverlay visible={!ready} />;
}

/**
 * Sits *inside* QueryClientProvider on purpose: the data-sync hooks below call
 * useQuery, and a hook invoked above the provider cannot see its context.
 */
function AppShell({ colorScheme }: { colorScheme: 'light' | 'dark' }) {
  const pathname = usePathname();

  // The onboarding flag lives in MMKV, not in a store, so re-read it whenever
  // the route changes — finishing onboarding ends with router.replace('/'),
  // which is enough to flip this without a subscription.
  const onboarded = useMemo(() => loadOnboarding().hasCompletedOnboarding, [pathname]);

  useAgentStatusPolling(5000, onboarded);
  // Keeps the home-screen widgets' snapshot current.
  useWidgetSync();
  // Drops A2UI surfaces whose message was deleted, now that they persist.
  useA2UIPrune();
  // Server is the source of truth for the drawer spaces once reachable.
  // Held back until onboarding finishes: a dozen failing requests on the
  // welcome screen only produced a transport-error toast over the UI.
  // Cached spaces paint first, then the live queries overwrite them.
  useServerSpacesSync(onboarded);
  // SQLite: hydrate the transcript, then replay anything queued offline.
  useEffect(() => startLocalFirst(), []);
  // Watches the system share sheet; emits a context event and hands content
  // to the chat screen.
  useShareIntake();
  // Drains the notification listener into the local L0 table while foregrounded.
  useLocalNotificationL0();
  // Digests non-OTP inbox SMS (parcel codes, bills, travel) into the same table.
  useLocalSmsIngest();
  // Foreground clipboard sensing: structured facts only, for proactive reasoning.
  useClipboardSense();
  // Foreground screenshot sensing: local OCR + digest, honours the 识屏 tile.
  useScreenshotSense();
  // Foreground step accumulation. Android cannot report steps retroactively,
  // so the daily total is built from these deltas.
  useEffect(() => startStepAccumulator(), []);
  // Foreground/interval position refresh, gated on real movement so the
  // geocode round-trip is not paid for a stationary user.
  useEffect(() => startLocationRefresh(), []);
  // Derive default-radius geofences from remembered home/office places once authenticated.
  useEffect(() => {
    if (!onboarded) return;
    void syncGeofencesFromLearnedPlaces().catch((error) =>
      console.warn('[geofence] learned-place sync failed', error),
    );
  }, [onboarded]);

  return (
    <BottomSheetModalProvider>
      <ThemeProvider value={NAV_THEME[colorScheme]}>
        <FlatThemeProvider scheme={colorScheme}>
          <ComposerUiProvider>
            <AuroraBackground>
              <GlobalSheetsProvider>
                <Stack
                  screenOptions={{
                    headerShown: false,
                    contentStyle: { backgroundColor: 'transparent' },
                  }}>
                  {/* No `index` route exists at the app root: the initial screen is
                      `(drawer)`, per `unstable_settings.anchor` above. Declaring a
                      missing route here made expo-router warn
                      "No route named index exists in nested children" on every
                      navigation. */}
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
              </GlobalSheetsProvider>
            </AuroraBackground>
            <PortalHost />
            {/* Above every screen: system heads-ups are suppressed while the
                app is foregrounded, so this is the only notification surface. */}
            <InAppBanner />
            <UpdateReadyBanner />
            <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
          </ComposerUiProvider>
        </FlatThemeProvider>
      </ThemeProvider>
    </BottomSheetModalProvider>
  );
}
