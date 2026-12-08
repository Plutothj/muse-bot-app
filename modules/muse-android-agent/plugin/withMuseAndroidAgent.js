const { withAndroidManifest } = require('@expo/config-plugins');

/**
 * Registers the accessibility service, notification listener, package
 * visibility and required build-time permissions in AndroidManifest.xml.
 *
 * Written as plain CommonJS on purpose: Expo resolves config plugins with a
 * bare `require`, so a `.ts` plugin would only work when a TS loader happens
 * to be present. Keeping this file JS guarantees `npx expo prebuild` works
 * from a clean checkout.
 */

/** Permissions the agent needs at build time (runtime ones are requested in-app). */
const PERMISSIONS = [
  // Location + geofencing
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_BACKGROUND_LOCATION',
  // System calendar / contacts (L1 device control)
  'android.permission.READ_CALENDAR',
  'android.permission.WRITE_CALENDAR',
  'android.permission.READ_CONTACTS',
  // Notifications for proactive delivery
  'android.permission.POST_NOTIFICATIONS',
  // AlarmClock intents + survival across reboot
  'android.permission.SET_ALARM',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  // Foreground service for the notification listener / device channel
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
  // Lets us open target apps by package for accessibility automation
  'android.permission.QUERY_ALL_PACKAGES',
  // Call state for the silence gate; the peer name additionally needs call log.
  'android.permission.READ_PHONE_STATE',
  'android.permission.READ_CALL_LOG',
  // Wake word: microphone foreground service + always-on listening.
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',
  'android.permission.WAKE_LOCK',
  // NFC tag routines (sleep, desk, car).
  'android.permission.NFC',
  // Post-call suggestion reads the name from contacts.
];

const withMuseAndroidAgent = (config) =>
  withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    const app = manifest.application && manifest.application[0];
    if (!app) return config;

    // --- permissions -------------------------------------------------------
    manifest['uses-permission'] = manifest['uses-permission'] || [];
    const hasPermission = (name) =>
      manifest['uses-permission'].some((item) => item.$['android:name'] === name);
    for (const name of PERMISSIONS) {
      if (!hasPermission(name)) {
        manifest['uses-permission'].push({ $: { 'android:name': name } });
      }
    }

    // --- package visibility (Android 11+) ----------------------------------
    // Without this, getLaunchIntentForPackage() returns null for every app and
    // `open_app` in the phone-use action list silently no-ops.
    manifest.queries = manifest.queries || [];
    const hasMainQuery = manifest.queries.some((query) =>
      (query.intent || []).some((intent) =>
        (intent.action || []).some(
          (action) => action.$['android:name'] === 'android.intent.action.MAIN',
        ),
      ),
    );
    if (!hasMainQuery) {
      manifest.queries.push({
        intent: [{ action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }] }],
      });
    }

    // --- services ----------------------------------------------------------
    app.service = app.service || [];
    const hasService = (name) =>
      app.service.some((service) => service.$['android:name'] === name);

    if (!hasService('expo.modules.museagent.MuseAccessibilityService')) {
      app.service.push({
        $: {
          'android:name': 'expo.modules.museagent.MuseAccessibilityService',
          'android:exported': 'true',
          'android:label': 'Muse 自动化',
          'android:permission': 'android.permission.BIND_ACCESSIBILITY_SERVICE',
        },
        'intent-filter': [
          {
            action: [
              { $: { 'android:name': 'android.accessibilityservice.AccessibilityService' } },
            ],
          },
        ],
        'meta-data': [
          {
            $: {
              'android:name': 'android.accessibilityservice',
              'android:resource': '@xml/muse_accessibility_config',
            },
          },
        ],
      });
    }

    if (!hasService('expo.modules.museagent.MuseNotificationListener')) {
      app.service.push({
        $: {
          'android:name': 'expo.modules.museagent.MuseNotificationListener',
          'android:exported': 'false',
          'android:label': 'Muse 通知感知',
          'android:permission': 'android.permission.BIND_NOTIFICATION_LISTENER_SERVICE',
        },
        'intent-filter': [
          {
            action: [
              {
                $: {
                  'android:name': 'android.service.notification.NotificationListenerService',
                },
              },
            ],
          },
        ],
      });
    }

    // Foreground service keeps the device socket alive so pushed approvals and
    // proactive messages arrive while the app is backgrounded.
    if (!hasService('expo.modules.museagent.MuseForegroundService')) {
      app.service.push({
        $: {
          'android:name': 'expo.modules.museagent.MuseForegroundService',
          'android:exported': 'false',
          'android:foregroundServiceType': 'dataSync',
        },
      });
    }

    // Quick Settings tiles: reach Muse from any screen, including over a
    // full-screen app where the launcher is unavailable.
    const tiles = [
      {
        name: 'expo.modules.museagent.MuseQuickTileService',
        label: '问 Muse',
        icon: 'android:drawable/ic_btn_speak_now',
      },
      {
        name: 'expo.modules.museagent.MuseCaptureTileService',
        label: '识屏记一笔',
        icon: 'android:drawable/ic_menu_camera',
      },
    ];
    for (const tile of tiles) {
      if (hasService(tile.name)) continue;
      app.service.push({
        $: {
          'android:name': tile.name,
          'android:exported': 'true',
          'android:label': tile.label,
          'android:icon': tile.icon,
          'android:permission': 'android.permission.BIND_QUICK_SETTINGS_TILE',
        },
        'intent-filter': [
          {
            action: [{ $: { 'android:name': 'android.service.quicksettings.action.QS_TILE' } }],
          },
        ],
        'meta-data': [
          { $: { 'android:name': 'android.service.quicksettings.TOGGLEABLE_TILE', 'android:value': 'false' } },
        ],
      });
    }

    // Default digital assistant role. Android requires the interaction service
    // plus its session service to appear under Default apps → Digital assistant.
    if (!hasService('expo.modules.museagent.MuseVoiceInteractionService')) {
      app.service.push({
        $: {
          'android:name': 'expo.modules.museagent.MuseVoiceInteractionService',
          'android:exported': 'true',
          'android:permission': 'android.permission.BIND_VOICE_INTERACTION',
        },
        'meta-data': [
          { $: { 'android:name': 'android.voice_interaction', 'android:resource': '@xml/muse_voice_interaction' } },
        ],
      });
    }
    if (!hasService('expo.modules.museagent.MuseVoiceSessionService')) {
      app.service.push({
        $: {
          'android:name': 'expo.modules.museagent.MuseVoiceSessionService',
          'android:exported': 'false',
          'android:permission': 'android.permission.BIND_VOICE_INTERACTION',
        },
      });
    }

    // Wake-word listener: microphone-typed foreground service. Declared here so
    // the merged manifest matches MuseWakeWordService.startForeground().
    if (!hasService('expo.modules.museagent.MuseWakeWordService')) {
      app.service.push({
        $: {
          'android:name': 'expo.modules.museagent.MuseWakeWordService',
          'android:exported': 'false',
          'android:foregroundServiceType': 'microphone',
        },
      });
    }

    return config;
  });

module.exports = withMuseAndroidAgent;
module.exports.PERMISSIONS = PERMISSIONS;
