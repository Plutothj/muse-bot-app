import { router } from 'expo-router';
import { MicOff, PhoneOff, Text as TextIcon } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';


const modes = ['全屏形象', '伴随模式', '仅语音'] as const;

export default function VoiceScreen() {
  const [mode, setMode] = useState<(typeof modes)[number]>('全屏形象');
  const [muted, setMuted] = useState(false);
  const pulse = useSharedValue(0.9);

  useEffect(() => {
    pulse.value = withRepeat(withTiming(1.08, { duration: 1600, easing: Easing.inOut(Easing.ease) }), -1, true);
  }, [pulse]);

  const orbStyle = useAnimatedStyle(() => ({ transform: [{ scale: pulse.value }] }));

  return (
    <View style={styles.container}>
      <View style={styles.modeRow}>
        {modes.map((item) => (
          <Pressable key={item} onPress={() => setMode(item)} style={[styles.modePill, mode === item && styles.modePillActive]}>
            <Text style={[styles.modeText, mode === item && styles.modeTextActive]}>{item}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.orbWrap}>
        <View style={styles.orbStack}>
          {/* Concentric brand-blue halos: same hue, only opacity changes. */}
          <View style={[styles.orbLayer, { width: 268, height: 268, opacity: 0.07, backgroundColor: '#0A6BFF' }]} />
          <View style={[styles.orbLayer, { width: 238, height: 238, opacity: 0.12, backgroundColor: '#0A6BFF' }]} />
          <Animated.View style={[styles.orb, orbStyle]}>
            <View style={styles.orbGradient} />
          </Animated.View>
        </View>
        <Text style={styles.caption}>{muted ? '已静音' : '正在聆听…'}</Text>
        <Text style={styles.subCaption}>随时可以打断我</Text>
      </View>

      <View style={styles.controls}>
        <Pressable style={styles.controlButton} onPress={() => setMuted((value) => !value)}>
          <MicOff size={22} color="#FFFFFF" />
        </Pressable>
        <Pressable style={styles.controlButton} onPress={() => router.back()}>
          <TextIcon size={22} color="#FFFFFF" />
        </Pressable>
        <Pressable style={[styles.controlButton, styles.hangup]} onPress={() => router.back()}>
          <PhoneOff size={22} color="#FFFFFF" />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0B0C0F', paddingTop: 64, paddingBottom: 48, alignItems: 'center' },
  modeRow: { flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: 9999, padding: 4, gap: 2 },
  modePill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 9999 },
  modePillActive: { backgroundColor: 'rgba(255,255,255,0.16)' },
  modeText: { color: 'rgba(255,255,255,0.55)', fontSize: 12, fontWeight: '600' },
  modeTextActive: { color: '#FFFFFF' },
  orbWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20 },
  orbStack: { alignItems: 'center', justifyContent: 'center' },
  orbLayer: { position: 'absolute', borderRadius: 9999 },
  orb: { width: 220, height: 220, borderRadius: 110, overflow: 'hidden', opacity: 0.92 },
  orbGradient: { flex: 1, backgroundColor: '#0A6BFF' },
  caption: { color: '#FFFFFF', fontSize: 18, fontWeight: '600' },
  subCaption: { color: 'rgba(255,255,255,0.55)', fontSize: 13 },
  controls: { flexDirection: 'row', gap: 18 },
  controlButton: { width: 56, height: 56, borderRadius: 28, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  hangup: { backgroundColor: '#EF4444' },
});
