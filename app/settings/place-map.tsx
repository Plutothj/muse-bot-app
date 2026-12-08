import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { ArrowLeft, Check } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { useColorScheme } from '@/components/useColorScheme';
import { apiFetch } from '@/src/api/http';
import { Colors } from '@/src/theme/tokens';

/**
 * Map picker for a saved place.
 *
 * Uses Amap's JS API inside a WebView because dragging a pin is the only way to
 * capture an address the user cannot name (an unlabelled building, a specific
 * gate of a large campus). The search picker stays the default path — it needs no
 * client key — and this is the escape hatch.
 *
 * Security note: the JS API key and its security code are visible to anyone who
 * decompiles the APK. They must be restricted to this app's signing certificate
 * in the Amap console, and the quota should be treated as public. Server-side
 * calls (reverse geocode, routing) use a separate *Web service* key that never
 * leaves the backend.
 */

const JS_KEY = process.env.EXPO_PUBLIC_AMAP_JS_KEY;
const SECURITY_CODE = process.env.EXPO_PUBLIC_AMAP_SECURITY_CODE;

/** Amap center format is lng,lat. Defaults to Tiananmen when nothing is known. */
const DEFAULT_CENTER = { lng: 116.3975, lat: 39.9087 };

/**
 * The page posts a message for every map move, and once when the SDK is ready.
 * The bridge is a plain JSON string so both platforms behave identically.
 */
function buildMapHtml(input: { lng: number; lat: number; dark: boolean }): string {
  const jsKey = JS_KEY ?? '';
  const security = SECURITY_CODE ?? '';

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
  <style>
    html, body, #map { height: 100%; margin: 0; padding: 0; background: ${input.dark ? '#0B0C0F' : '#F6F7F9'}; }
    /* The pin is CSS, not an Amap marker: a marker would have to be re-created on
       every move, and a fixed centre pin is what "select this spot" means. */
    #pin {
      position: fixed; left: 50%; top: 50%; width: 26px; height: 34px;
      transform: translate(-50%, -100%);
      pointer-events: none; z-index: 10;
    }
    #pin::before {
      content: ''; position: absolute; left: 50%; top: 0; width: 22px; height: 22px;
      margin-left: -11px; border-radius: 50% 50% 50% 0;
      transform: rotate(-45deg); background: ${input.dark ? '#3B82F6' : '#0064E0'};
      box-shadow: 0 2px 8px rgba(0,0,0,0.3);
    }
    #pin::after {
      content: ''; position: absolute; left: 50%; bottom: 0; width: 2px; height: 12px;
      margin-left: -1px; background: ${input.dark ? '#3B82F6' : '#0064E0'};
    }
    #error {
      position: fixed; inset: 0; display: none; align-items: center; justify-content: center;
      padding: 24px; font: 13px/1.5 -apple-system, system-ui, sans-serif;
      color: ${input.dark ? '#F3F5F8' : '#111318'}; text-align: center;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <div id="pin"></div>
  <div id="error"></div>

  <script>
    // Must be set before the SDK script loads, otherwise the request is rejected
    // with INVALID_USER_SCODE.
    window._AMapSecurityConfig = { securityJsCode: ${JSON.stringify(security)} };

    function post(payload) {
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify(payload));
      }
    }
    function fail(message) {
      var el = document.getElementById('error');
      el.style.display = 'flex';
      el.textContent = message;
      post({ type: 'error', message: message });
    }

    if (!${JSON.stringify(jsKey)}) {
      fail('未配置高德 JS API Key，无法显示地图。请使用「搜索地点」。');
    } else {
      var script = document.createElement('script');
      script.src = 'https://webapi.amap.com/maps?v=2.0&key=' + ${JSON.stringify(jsKey)};
      script.onerror = function () { fail('高德地图脚本加载失败，请检查网络或 Key。'); };
      script.onload = function () {
        try {
          var map = new AMap.Map('map', {
            zoom: 16,
            center: [${input.lng}, ${input.lat}],
            viewMode: '2D',
            showLabel: true,
          });

          function report() {
            var c = map.getCenter();
            post({ type: 'move', lng: c.lng, lat: c.lat });
          }

          map.on('moveend', report);
          // A regeocode on every frame would be a request storm; only the settle
          // event is reported, and the native side debounces again.
          post({ type: 'ready' });
          report();
        } catch (e) {
          fail('地图初始化失败：' + (e && e.message ? e.message : e));
        }
      };
      document.body.appendChild(script);
    }
  </script>
</body>
</html>`;
}

type Params = { key?: string; label?: string };

export default function MapPickerScreen() {
  const { key = 'home', label = '地点' } = useLocalSearchParams<Params>();
  const scheme = useColorScheme();
  const palette = Colors[scheme];

  const [center, setCenter] = useState(DEFAULT_CENTER);
  const [address, setAddress] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Regeocoding is a network call per map settle; a small debounce keeps a drag
  // gesture from firing a dozen of them.
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  const html = useMemo(
    () => buildMapHtml({ ...center, dark: scheme === 'dark' }),
    // The html is only a starting point; moving the map must not reload it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const resolveCenter = useCallback(async (lng: number, lat: number) => {
    try {
      const result = await apiFetch<{ found?: boolean; address?: string; poiName?: string }>(
        `/v1/location/resolve?lat=${lat}&lng=${lng}`,
      );
      if (result.found) {
        setAddress(result.poiName ? `${result.poiName} · ${result.address ?? ''}` : result.address ?? null);
      } else {
        setAddress(null);
      }
    } catch {
      setAddress(null);
    }
  }, []);

  const onMessage = useCallback(
    (event: WebViewMessageEvent) => {
      let payload: { type?: string; lng?: number; lat?: number; message?: string };
      try {
        payload = JSON.parse(event.nativeEvent.data);
      } catch {
        return;
      }

      if (payload.type === 'ready') {
        setReady(true);
        return;
      }
      if (payload.type === 'error') {
        setError(payload.message ?? '地图加载失败');
        return;
      }
      if (payload.type === 'move' && Number.isFinite(payload.lng) && Number.isFinite(payload.lat)) {
        const next = { lng: Number(payload.lng), lat: Number(payload.lat) };
        setCenter(next);
        setError(null);
        if (debounce.current) clearTimeout(debounce.current);
        debounce.current = setTimeout(() => void resolveCenter(next.lng, next.lat), 350);
      }
    },
    [resolveCenter],
  );

  async function confirm() {
    if (saving) return;
    setSaving(true);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    try {
      await apiFetch('/v1/places', {
        method: 'POST',
        body: {
          key,
          label,
          lat: center.lat,
          lng: center.lng,
          address: address ?? `${center.lat.toFixed(5)}, ${center.lng.toFixed(5)}`,
        },
      });
      router.back();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={[styles.container, { backgroundColor: palette.bgCanvas }]}>
      <View style={[styles.header, { borderBottomColor: palette.borderSubtle }]}>
        <Pressable
          onPress={() => router.back()}
          style={[styles.iconButton, { backgroundColor: palette.bgSurfaceElevated }]}>
          <ArrowLeft size={20} color={palette.textPrimary} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: palette.textPrimary }]}>拖动地图，把 {label} 放在针尖</Text>
          <Text style={{ color: palette.textTertiary, fontSize: 11 }} numberOfLines={1}>
            {center.lat.toFixed(5)}, {center.lng.toFixed(5)}
          </Text>
        </View>
      </View>

      <View style={{ flex: 1 }}>
        <WebView
          source={{ html }}
          originWhitelist={['*']}
          javaScriptEnabled
          domStorageEnabled
          onMessage={onMessage}
          onError={() => setError('地图加载失败，请检查网络')}
          style={styles.webview}
        />
        {!ready && !error ? (
          <View style={styles.overlay}>
            <ActivityIndicator color={palette.accentPrimary} />
          </View>
        ) : null}
      </View>

      <View style={[styles.footer, { borderTopColor: palette.borderSubtle, backgroundColor: palette.bgSurface }]}>
        {error ? (
          <Text style={{ color: palette.statusDanger, fontSize: 12, marginBottom: 8 }}>{error}</Text>
        ) : null}
        <Text style={{ color: palette.textSecondary, fontSize: 13, marginBottom: 10 }} numberOfLines={2}>
          {address ?? '正在识别地址…'}
        </Text>
        <Pressable
          disabled={saving || !ready}
          onPress={confirm}
          style={[
            styles.confirm,
            { backgroundColor: palette.accentPrimary, opacity: saving || !ready ? 0.5 : 1 },
          ]}>
          <Check size={16} color="#FFFFFF" />
          <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 14 }}>
            {saving ? '保存中…' : `就用这个位置作为${label}`}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingTop: 56,
    paddingHorizontal: 16,
    paddingBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconButton: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, fontWeight: '600' },
  webview: { flex: 1, backgroundColor: 'transparent' },
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.25)',
  },
  footer: { padding: 16, borderTopWidth: StyleSheet.hairlineWidth },
  confirm: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
    paddingVertical: 13,
  },
});
