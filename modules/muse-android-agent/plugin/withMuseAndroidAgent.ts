import { ConfigPlugin, withAndroidManifest } from '@expo/config-plugins';

/**
 * Registers the accessibility service, notification listener and required
 * permissions in AndroidManifest.xml.
 */
const withMuseAndroidAgent: ConfigPlugin = (config) =>
  withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    const app = manifest.application?.[0];
    if (!app) return config;

    app.service = app.service ?? [];

    const hasService = (name: string) => app.service?.some((service) => service.$['android:name'] === name);

    if (!hasService('expo.modules.museagent.MuseAccessibilityService')) {
      app.service.push({
        $: {
          'android:name': 'expo.modules.museagent.MuseAccessibilityService',
          'android:exported': 'true',
          'android:label': 'Muse 自动化',
          'android:permission': 'android.permission.BIND_ACCESSIBILITY_SERVICE',
        },
        'intent-filter': [
          { action: [{ $: { 'android:name': 'android.accessibilityservice.AccessibilityService' } }] },
        ],
        'meta-data': [
          {
            $: {
              'android:name': 'android.accessibilityservice',
              'android:resource': '@xml/muse_accessibility_config',
            },
          },
        ],
      } as never);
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
          { action: [{ $: { 'android:name': 'android.service.notification.NotificationListenerService' } }] },
        ],
      } as never);
    }

    return config;
  });

export default withMuseAndroidAgent;
