import { useEffect, useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ImageURISource, StyleProp, ViewStyle } from 'react-native';
import * as Haptics from 'expo-haptics';

import { API_BASE_URL, getAuthToken } from '@/src/api/http';
import { loadAuthToken } from '@/src/services/authToken';
import { attachmentRequest } from '@/src/services/chatAttachments';

export function ChatAttachmentImage({ uri, style, foreground, background }: {
  uri: string;
  style: StyleProp<ViewStyle>;
  foreground: string;
  background: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const [source, setSource] = useState<ImageURISource | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | undefined;
    const controller = new AbortController();
    setSource(null);
    setError(null);
    setLoading(true);
    async function prepare() {
      await loadAuthToken();
      const request = attachmentRequest(uri, API_BASE_URL, getAuthToken());
      if (cancelled) return;
      if (Platform.OS === 'web' && request.headers) {
        const response = await fetch(request.uri, { headers: request.headers, signal: controller.signal, redirect: 'error' });
        if (!response.ok) throw new Error(response.status === 401 ? '登录已失效' : '图片暂不可用');
        const blob = await response.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setSource({ uri: objectUrl });
      } else {
        setSource(request);
      }
    }
    void prepare().catch((failure: unknown) => {
      if (cancelled) return;
      setError(failure instanceof Error && failure.message === '登录已失效' ? failure.message : '图片暂不可用');
      setLoading(false);
    });
    return () => {
      cancelled = true;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [uri, attempt]);

  return (
    <View style={[style, { overflow: 'hidden', backgroundColor: background }]}>
      {source && !error ? (
        <Image key={attempt} source={source} style={StyleSheet.absoluteFill} resizeMode="cover"
          accessibilityLabel="聊天图片"
          onLoad={() => setLoading(false)}
          onError={() => { setLoading(false); setError('图片暂不可用'); }} />
      ) : null}
      {error ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`${error}，点击重试`}
          style={styles.placeholder} onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            setAttempt((current) => current + 1);
          }}>
          <Text style={[styles.label, { color: foreground }]}>{error}{'\n'}点击重试</Text>
        </Pressable>
      ) : loading ? (
        <View style={styles.placeholder}><Text style={[styles.label, { color: foreground }]}>加载图片…</Text></View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  placeholder: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center', padding: 8 },
  label: { fontSize: 12, lineHeight: 18, textAlign: 'center' },
});
