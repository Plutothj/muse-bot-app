import {
  BatteryCharging,
  Bell,
  BellRing,
  Calendar,
  Camera,
  Clock,
  Footprints,
  Heart,
  Image as ImageIcon,
  MapPin,
  Mic,
  Phone,
  PhoneMissed,
  Smartphone,
  Users,
} from 'lucide-react-native';
import { View } from 'react-native';

import { useSpecPalette } from '@/src/components/ui/spec';
import type { PermissionIconName, PermissionTier } from '@/src/services/permissions/catalog';

export function PermissionIcon({
  name,
  tier = 'essential',
  size = 18,
  boxSize = 36,
}: {
  name: PermissionIconName;
  tier?: PermissionTier;
  size?: number;
  boxSize?: number;
}) {
  const palette = useSpecPalette();

  const accent =
    tier === 'essential'
      ? palette.accentPrimary
      : tier === 'context'
        ? palette.statusRunning
        : palette.statusWarning;

  const bg =
    tier === 'essential'
      ? palette.accentSoft
      : tier === 'context'
        ? palette.statusOkSoft
        : palette.statusWarnSoft;

  const iconProps = { size, color: accent, strokeWidth: 2 };

  function renderIcon() {
    switch (name) {
      case 'bell':
        return <Bell {...iconProps} />;
      case 'map-pin':
        return <MapPin {...iconProps} />;
      case 'calendar':
        return <Calendar {...iconProps} />;
      case 'battery':
        return <BatteryCharging {...iconProps} />;
      case 'footprints':
        return <Footprints {...iconProps} />;
      case 'heart':
        return <Heart {...iconProps} />;
      case 'bell-ring':
        return <BellRing {...iconProps} />;
      case 'clock':
        return <Clock {...iconProps} />;
      case 'users':
        return <Users {...iconProps} />;
      case 'mic':
        return <Mic {...iconProps} />;
      case 'camera':
        return <Camera {...iconProps} />;
      case 'smartphone':
        return <Smartphone {...iconProps} />;
      case 'phone':
        return <Phone {...iconProps} />;
      case 'phone-missed':
        return <PhoneMissed {...iconProps} />;
      case 'image':
        return <ImageIcon {...iconProps} />;
    }
  }

  return (
    <View
      style={{
        width: boxSize,
        height: boxSize,
        borderRadius: Math.round(boxSize * 0.3),
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      {renderIcon()}
    </View>
  );
}
