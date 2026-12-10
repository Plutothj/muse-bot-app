import { Canvas, useThree } from '@react-three/fiber/native';
import * as Haptics from 'expo-haptics';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Minus, Plus, RotateCcw } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import useControls from 'r3f-native-orbitcontrols';
import { Spherical, Vector3 } from 'three';

import type { MemoryPlanetProps } from '@/src/components/memory/MemoryPlanet';
import { IconButton, Typography, useSpecPalette } from '@/src/components/ui/spec';
import { buildMemorySphere } from '@/src/services/memoryGraphModel';

type CameraAction = 'left' | 'right' | 'up' | 'down' | 'in' | 'out' | 'reset';
type CameraController = (action: CameraAction) => void;

function CameraBridge({ onReady }: { onReady: (controller: CameraController | null) => void }) {
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    onReady((action) => {
      if (action === 'reset') camera.position.set(0, 0.4, 4.7);
      else {
        const position = new Spherical().setFromVector3(camera.position);
        if (action === 'left') position.theta -= 0.3;
        if (action === 'right') position.theta += 0.3;
        if (action === 'up') position.phi = Math.max(0.15, position.phi - 0.25);
        if (action === 'down') position.phi = Math.min(Math.PI - 0.15, position.phi + 0.25);
        if (action === 'in') position.radius = Math.max(2.8, position.radius * 0.85);
        if (action === 'out') position.radius = Math.min(7, position.radius / 0.85);
        camera.position.setFromSpherical(position);
      }
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
      invalidate();
    });
    return () => onReady(null);
  }, [camera, invalidate, onReady]);
  return null;
}

export default function MemoryPlanetScene({ nodes, offset, onSelect, onInteractionChange }: MemoryPlanetProps) {
  const palette = useSpecPalette();
  const [size, setSize] = useState(320);
  const [OrbitControls, events] = useControls();
  const cameraController = useRef<CameraController | null>(null);
  const invalidateScene = useRef<(() => void) | null>(null);
  const model = useMemo(() => buildMemorySphere(nodes, offset), [nodes, offset]);
  const target = useMemo(() => new Vector3(), []);
  const cameraOptions = useMemo(() => ({ position: [0, 0.4, 4.7] as [number, number, number], fov: 42, near: 0.1, far: 30 }), []);
  const rendererOptions = useMemo(() => ({ antialias: true, powerPreference: 'low-power' as const }), []);
  useEffect(() => () => { invalidateScene.current = null; onInteractionChange(false); }, [onInteractionChange]);
  const onReady = useCallback((controller: CameraController | null) => { cameraController.current = controller; }, []);
  const positions = useMemo(() => model.points.map((point) => [point.x * 1.1, point.y * 1.1, point.z * 1.1] as [number, number, number]), [model]);
  const lines = useMemo(() => (['category', 'person'] as const).map((reason) => ({
    reason,
    coordinates: new Float32Array(model.links.filter((link) => link.reason === reason).flatMap((link) => [...positions[link.from], ...positions[link.to]])),
  })), [model, positions]);
  const adjust = (action: CameraAction) => { void Haptics.selectionAsync(); cameraController.current?.(action); };

  return (
    <View style={{ gap: 8 }}>
      <View {...events} style={{ height: size, width: '100%' }}
        onLayout={(event) => { setSize(Math.min(460, Math.max(220, event.nativeEvent.layout.width))); events.onLayout(event); }}
        onTouchStart={() => onInteractionChange(true)} onTouchEnd={() => onInteractionChange(false)} onTouchCancel={() => onInteractionChange(false)}
        onResponderMove={(event) => { events.onResponderMove(event); invalidateScene.current?.(); }}
        onResponderRelease={() => { events.onResponderRelease(); onInteractionChange(false); }}
        accessibilityLabel={`三维记忆星球，展示 ${model.nodes.length} 个真实节点。拖动旋转，双指缩放，也可使用下方按钮或列表。`}>
        <Canvas frameloop="demand" camera={cameraOptions}
          gl={rendererOptions} onCreated={(state) => { invalidateScene.current = state.invalidate; state.camera.lookAt(0, 0, 0); }}>
          <color attach="background" args={[palette.bgCanvas]} />
          <OrbitControls target={target} enablePan={false} minZoom={2.8} maxZoom={7} minPolarAngle={0.15} maxPolarAngle={Math.PI - 0.15} dampingFactor={1} />
          <CameraBridge onReady={onReady} />
          <mesh>
            <sphereGeometry args={[1.02, 32, 24]} />
            <meshBasicMaterial color={palette.accentSoft} transparent opacity={0.4} depthWrite={false} />
          </mesh>
          <mesh>
            <sphereGeometry args={[1.025, 16, 8]} />
            <meshBasicMaterial color={palette.borderStrong} wireframe transparent opacity={0.12} depthWrite={false} />
          </mesh>
          {lines.filter((line) => line.coordinates.length).map((line) => (
            <lineSegments key={line.reason}>
              <bufferGeometry><bufferAttribute attach="attributes-position" args={[line.coordinates, 3]} /></bufferGeometry>
              <lineBasicMaterial color={palette.accentPrimary} transparent opacity={line.reason === 'person' ? 0.42 : 0.2} depthWrite={false} />
            </lineSegments>
          ))}
          {model.nodes.map((node, index) => (
            <group key={node.id} position={positions[index]} onClick={(event) => {
              if (event.delta > 8) return;
              event.stopPropagation();
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onSelect(node);
            }}>
              <mesh><sphereGeometry args={[0.085, 10, 8]} /><meshBasicMaterial color={palette.accentPrimary} transparent opacity={0.12} depthWrite={false} /></mesh>
              <mesh><sphereGeometry args={[node.category === 'important_date' ? 0.045 : 0.032, 10, 8]} /><meshBasicMaterial color={palette.accentPrimary} /></mesh>
            </group>
          ))}
        </Canvas>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 4 }}>
        <IconButton accessibilityLabel="向左旋转记忆星球" onPress={() => adjust('left')}><ChevronLeft size={20} color={palette.textPrimary} /></IconButton>
        <IconButton accessibilityLabel="向右旋转记忆星球" onPress={() => adjust('right')}><ChevronRight size={20} color={palette.textPrimary} /></IconButton>
        <IconButton accessibilityLabel="向上旋转记忆星球" onPress={() => adjust('up')}><ChevronUp size={20} color={palette.textPrimary} /></IconButton>
        <IconButton accessibilityLabel="向下旋转记忆星球" onPress={() => adjust('down')}><ChevronDown size={20} color={palette.textPrimary} /></IconButton>
        <IconButton accessibilityLabel="缩小记忆星球" onPress={() => adjust('out')}><Minus size={20} color={palette.textPrimary} /></IconButton>
        <IconButton accessibilityLabel="放大记忆星球" onPress={() => adjust('in')}><Plus size={20} color={palette.textPrimary} /></IconButton>
        <IconButton accessibilityLabel="复位记忆星球" onPress={() => adjust('reset')}><RotateCcw size={18} color={palette.textPrimary} /></IconButton>
      </View>
      <Text style={[Typography.caption, { color: palette.textSecondary, textAlign: 'center' }]}>拖动旋转 · 双指缩放 · 点亮节点查看记忆</Text>
      <Text style={[Typography.caption, { color: palette.textTertiary, textAlign: 'center' }]}>连线表示同类别或明确的同一人物</Text>
    </View>
  );
}
