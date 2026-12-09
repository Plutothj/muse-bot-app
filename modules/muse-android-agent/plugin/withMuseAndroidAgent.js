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
  // Outbound SMS and calls. Both are approval-gated in the app; the permissions
  // let the approved action actually run, and each has a no-permission fallback
  // that opens the system composer/dialer instead.
  'android.permission.SEND_SMS',
  'android.permission.CALL_PHONE',
  // Wake word: microphone foreground service + always-on listening.
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',
  'android.permission.WAKE_LOCK',
  // NFC tag routines (sleep, desk, car).
  'android.permission.NFC',
  // Post-call suggestion reads the name from contacts.
  // Photo / screenshot OCR (Android 13+ granular media + Android 14+ partial access + <=12 legacy)
  'android.permission.READ_MEDIA_IMAGES',
  'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
  // Camera & microphone for multimodal capture, voice mode and wake word
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  // Hardware step counter / activity recognition
  'android.permission.ACTIVITY_RECOGNITION',
  // Battery optimisation exemption: without this declared, the
  // ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS intent resolves to no activity
  // and the "忽略电池优化" button silently does nothing.
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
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
    // Legacy photo read for Android 12 and below; capped at SDK 32 so Android 13+
    // uses READ_MEDIA_IMAGES / READ_MEDIA_VISUAL_USER_SELECTED cleanly.
    if (!hasPermission('android.permission.READ_EXTERNAL_STORAGE')) {
      manifest['uses-permission'].push({
        $: {
          'android:name': 'android.permission.READ_EXTERNAL_STORAGE',
          'android:maxSdkVersion': '32',
        },
      });
    }

    // --- soft input mode ---------------------------------------------------
    // `adjustNothing`, not `adjustResize`. Under edge-to-edge the window is not
    // resized for the IME anyway, and this codebase drives the keyboard offset
    // itself (a spacer that grows with the IME in the chat screen). Leaving
    // adjustResize in place made some OEM builds resize as well, which is what
    // double-shifted the composer off screen.
    app.activity = app.activity || [];
    for (const activity of app.activity) {
      const attrs = activity.$ || {};
      if (attrs['android:name'] === '.MainActivity' || attrs['android:name'] === 'com.anonymous.museapp.MainActivity') {
        attrs['android:windowSoftInputMode'] = 'adjustNothing';
        // Health Connect on Android 13 and below (and rationale clicks on 14+)
        // looks for this intent-filter on the main activity before allowing grants.
        activity['intent-filter'] = activity['intent-filter'] || [];
        const hasHealthRationale = activity['intent-filter'].some((filter) =>
          (filter.action || []).some(
            (action) => action.$['android:name'] === 'androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE',
          ),
        );
        if (!hasHealthRationale) {
          activity['intent-filter'].push({
            action: [{ $: { 'android:name': 'androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE' } }],
          });
        }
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

    // `getSpeechRecognitionServices()` only sees packages this app declares
    // visibility of. Without this query it returns an empty list on Android 11+
    // even when Google's recognizer is installed, which made the composer
    // conclude "本机没有可用的语音识别服务" on a device that has three.
    const hasRecognitionQuery = manifest.queries.some((query) =>
      (query.intent || []).some((intent) =>
        (intent.action || []).some(
          (action) => action.$['android:name'] === 'android.speech.RecognitionService',
        ),
      ),
    );
    if (!hasRecognitionQuery) {
      manifest.queries.push({
        intent: [
          { action: [{ $: { 'android:name': 'android.speech.RecognitionService' } }] },
        ],
      });
    }

    // Health Connect: the provider package must be visible to query it, and
    // Android 14+ additionally requires an activity-alias that answers the
    // permission-rationale intent. Without the alias the system refuses to show
    // the authorisation screen at all, which is why enabling health data did
    // nothing.
    const hasHealthQuery = manifest.queries.some((query) =>
      (query.package || []).some(
        (entry) => entry.$['android:name'] === 'com.google.android.apps.healthdata',
      ),
    );
    if (!hasHealthQuery) {
      manifest.queries.push({
        package: [{ $: { 'android:name': 'com.google.android.apps.healthdata' } }],
      });
    }

    const HEALTH_PRIVACY_PERMISSION = 'android.permission.START_VIEW_PERMISSION_USAGE';
    if (!hasPermission(HEALTH_PRIVACY_PERMISSION)) {
      manifest['uses-permission'].push({
        $: { 'android:name': HEALTH_PRIVACY_PERMISSION },
      });
    }

    // Read scopes that HealthConnectBridge.requiredPermissions() actually reads.
    // Declaring READ_RESTING_HEART_RATE (not only READ_HEART_RATE) is critical:
    // HealthConnectBridge checks RestingHeartRateRecord, so omitting it made
    // hasPermissions() permanently return false even after "Allow all".
    for (const scope of [
      'android.permission.health.READ_SLEEP',
      'android.permission.health.READ_RESTING_HEART_RATE',
      'android.permission.health.READ_HEART_RATE',
      'android.permission.health.READ_STEPS',
      'android.permission.health.READ_HEART_RATE_VARIABILITY',
    ]) {
      if (!hasPermission(scope)) {
        manifest['uses-permission'].push({ $: { 'android:name': scope } });
      }
    }

    app['activity-alias'] = app['activity-alias'] || [];
    const hasPrivacyAlias = app['activity-alias'].some(
      (alias) => alias.$['android:name'] === 'ViewPermissionUsageActivity',
    );
    if (!hasPrivacyAlias) {
      app['activity-alias'].push({
        $: {
          'android:name': 'ViewPermissionUsageActivity',
          'android:exported': 'true',
          'android:targetActivity': '.MainActivity',
          'android:permission': HEALTH_PRIVACY_PERMISSION,
        },
        'intent-filter': [
          {
            action: [{ $: { 'android:name': 'android.intent.action.VIEW_PERMISSION_USAGE' } }],
            category: [
              { $: { 'android:name': 'android.intent.category.HEALTH_PERMISSIONS' } },
            ],
          },
        ],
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
        icon: '@mipmap/ic_launcher',
      },
      {
        name: 'expo.modules.museagent.MuseCaptureTileService',
        label: '识屏记一笔',
        icon: '@mipmap/ic_launcher',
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
    // The `<intent-filter>` for android.service.voice.VoiceInteractionService is
    // what makes the service discoverable as a ROLE_ASSISTANT candidate; without
    // it the role dialog lists no Muse at all, so requesting the role silently
    // did nothing.
    if (!hasService('expo.modules.museagent.MuseVoiceInteractionService')) {
      app.service.push({
        $: {
          'android:name': 'expo.modules.museagent.MuseVoiceInteractionService',
          'android:exported': 'true',
          'android:permission': 'android.permission.BIND_VOICE_INTERACTION',
        },
        'intent-filter': [
          {
            action: [
              { $: { 'android:name': 'android.service.voice.VoiceInteractionService' } },
            ],
          },
        ],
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
    // Referenced by android:recognitionService in muse_voice_interaction.xml.
    if (!hasService('expo.modules.museagent.MuseRecognitionService')) {
      app.service.push({
        $: {
          'android:name': 'expo.modules.museagent.MuseRecognitionService',
          'android:exported': 'true',
          'android:permission': 'android.permission.BIND_SPEECH_RECOGNITION_SERVICE',
        },
        'intent-filter': [
          {
            action: [
              { $: { 'android:name': 'android.speech.RecognitionService' } },
            ],
          },
        ],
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
