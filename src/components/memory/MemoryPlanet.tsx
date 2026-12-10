import { requireOptionalNativeModule } from 'expo';
import { Component, Suspense, lazy, type ReactNode } from 'react';
import { ActivityIndicator, Platform, Text, View } from 'react-native';

import { Typography, useSpecPalette } from '@/src/components/ui/spec';
import type { MemoryNode } from '@/src/services/memoryGraphModel';

const MemoryPlanetScene = lazy(() => import('./MemoryPlanetScene'));

class PlanetBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export type MemoryPlanetProps = {
  nodes: MemoryNode[];
  offset: number;
  onSelect: (node: MemoryNode) => void;
  onInteractionChange: (active: boolean) => void;
};

export function MemoryPlanet(props: MemoryPlanetProps) {
  const palette = useSpecPalette();
  const available = Platform.OS === 'web' || !!requireOptionalNativeModule('ExpoGL');
  const fallback = <Text accessibilityRole="alert" style={[Typography.bodyChat, { color: palette.textSecondary, paddingVertical: 24 }]}>当前设备暂时无法显示三维星球。可切换到列表，搜索、查看与编辑所有记忆。</Text>;
  if (!available) return <Text style={[Typography.bodyChat, { color: palette.textSecondary, paddingVertical: 24 }]}>当前安装版本尚未包含三维视图。更新 App 后可使用星球；列表已可查看与编辑全部记忆。</Text>;
  return (
    <PlanetBoundary fallback={fallback}>
      <Suspense fallback={<View style={{ minHeight: 220, justifyContent: 'center' }}><ActivityIndicator color={palette.accentPrimary} accessibilityLabel="正在准备三维记忆星球" /></View>}>
        <MemoryPlanetScene {...props} />
      </Suspense>
    </PlanetBoundary>
  );
}
