import { router, useLocalSearchParams } from 'expo-router';
import { ArrowLeft, Share2 } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { WebView } from 'react-native-webview';

const artifactHtml = `
<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      body { font-family: -apple-system, system-ui, sans-serif; margin: 0; padding: 24px; background: #F6F7F9; color: #111318; }
      h1 { font-size: 22px; margin: 0 0 4px; }
      p { color: #5B6270; font-size: 13px; margin: 0 0 20px; }
      .card { background: #fff; border: 1px solid #EAECEF; border-radius: 20px; padding: 16px; margin-bottom: 12px; }
      .row { display: flex; justify-content: space-between; padding: 6px 0; font-size: 14px; }
      .total { font-weight: 700; border-top: 1px solid #EAECEF; margin-top: 8px; padding-top: 12px; }
      .bar { height: 8px; border-radius: 999px; background: #EBF3FF; overflow: hidden; margin-top: 8px; }
      .bar > div { height: 100%; background: #0064E0; }
    </style>
  </head>
  <body>
    <h1>2026 Q4 家庭开支追踪器</h1>
    <p>由 Muse 根据本周账单自动生成</p>
    <div class="card">
      <div class="row"><span>餐饮</span><span>¥ 1,240</span></div>
      <div class="row"><span>交通</span><span>¥ 380</span></div>
      <div class="row"><span>订阅</span><span>¥ 268</span></div>
      <div class="row total"><span>本周合计</span><span>¥ 1,888</span></div>
      <div class="bar"><div style="width:64%"></div></div>
    </div>
  </body>
</html>`;

export default function ArtifactViewerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [prompt, setPrompt] = useState('');

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.iconButton}>
          <ArrowLeft size={20} color="#111318" />
        </Pressable>
        <Text style={styles.title}>Artifact · {id}</Text>
        <Pressable style={styles.iconButton}>
          <Share2 size={18} color="#111318" />
        </Pressable>
      </View>
      <WebView source={{ html: artifactHtml }} style={styles.webview} />
      <View style={styles.composer}>
        <TextInput
          value={prompt}
          onChangeText={setPrompt}
          placeholder="告诉 Muse 要怎么修改…"
          placeholderTextColor="#8E96A4"
          style={styles.input}
        />
        <Pressable style={styles.send}>
          <Text style={styles.sendText}>修改</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF' },
  header: { paddingTop: 56, paddingHorizontal: 16, paddingBottom: 12, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: 1, borderColor: '#EAECEF' },
  iconButton: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#F1F3F6', alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 16, fontWeight: '700', color: '#111318' },
  webview: { flex: 1 },
  composer: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderTopWidth: 1, borderColor: '#EAECEF' },
  input: { flex: 1, backgroundColor: '#F1F3F6', borderRadius: 9999, paddingHorizontal: 16, paddingVertical: 10, color: '#111318' },
  send: { backgroundColor: '#0064E0', borderRadius: 9999, paddingHorizontal: 16, paddingVertical: 10 },
  sendText: { color: '#FFFFFF', fontWeight: '700' },
});
