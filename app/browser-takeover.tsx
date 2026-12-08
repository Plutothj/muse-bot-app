import { useLocalSearchParams, router } from 'expo-router';
import { ArrowLeft, ShieldAlert } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';

export default function BrowserTakeoverScreen() {
  const params = useLocalSearchParams<{ url?: string }>();
  const url = params.url ?? 'https://amctheatres.com';

  return (
    <View style={styles.container}>
      <View style={styles.banner}>
        <ShieldAlert size={16} color="#F59E0B" />
        <Text style={styles.bannerText}>你正在接管浏览器 · Muse 将在你交还后继续</Text>
      </View>
      <WebView
        source={{ uri: url }}
        startInLoadingState
        onShouldStartLoadWithRequest={(request) => request.url.startsWith('https://') || request.url.startsWith('http://')}
        style={styles.webview}
      />
      <View style={styles.footer}>
        <Pressable style={styles.secondary} onPress={() => router.back()}>
          <ArrowLeft size={16} color="#111318" />
          <Text style={styles.secondaryText}>返回</Text>
        </Pressable>
        <Pressable style={styles.primary} onPress={() => router.back()}>
          <Text style={styles.primaryText}>交还给 Muse</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF' },
  banner: { paddingTop: 56, paddingHorizontal: 16, paddingBottom: 12, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FFF7E6' },
  bannerText: { color: '#92510A', fontSize: 12, fontWeight: '600', flex: 1 },
  webview: { flex: 1 },
  footer: { flexDirection: 'row', gap: 12, padding: 16, paddingBottom: 32, borderTopWidth: 1, borderColor: '#EAECEF' },
  secondary: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 9999, borderWidth: 1, borderColor: '#D4D8DF', paddingVertical: 12 },
  secondaryText: { color: '#111318', fontWeight: '600' },
  primary: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 9999, backgroundColor: '#0064E0', paddingVertical: 12 },
  primaryText: { color: '#FFFFFF', fontWeight: '700' },
});
