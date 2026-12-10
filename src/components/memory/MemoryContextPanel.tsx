import { Text, View } from 'react-native';

import { useSheetBus } from '@/src/components/sheets/sheetBus';
import { ListRow, SectionHeading, TextButton, Typography, useSpecPalette } from '@/src/components/ui/spec';
import { useContextStore } from '@/src/store/useContextStore';

function recordedAt(value?: string) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? `最近记录 ${date.toLocaleString()}` : '尚未记录采集时间';
}

export function MemoryContextPanel() {
  const palette = useSpecPalette();
  const sheets = useSheetBus();
  const snapshot = useContextStore((state) => state.snapshot);
  const settings = useContextStore((state) => state.settings);
  const permissions = snapshot.permissions;
  const locationAt = snapshot.location?.fixedAt || snapshot.observedAt?.location;
  const motionAt = snapshot.observedAt?.motion || snapshot.motion?.activityStartedAt;
  const location = settings.locationPrecision !== 'off' && permissions?.location !== 'denied' && permissions?.location && locationAt ? snapshot.location : undefined;
  const motion = settings.motion && permissions?.motion && motionAt ? snapshot.motion : undefined;
  const health = settings.health && snapshot.observedAt?.health && (permissions?.health === 'granted' || permissions?.health === 'partial') ? snapshot.health : undefined;
  const calendar = settings.calendar && permissions?.calendar && snapshot.observedAt?.calendarHint ? snapshot.calendarHint : undefined;
  const apps = permissions?.usage ? snapshot.localSignals?.topApps : undefined;
  const battery = settings.device ? snapshot.device.batteryLevel : undefined;
  return (
    <View style={{ gap: 12 }}>
      <SectionHeading>生活感知与最近记录</SectionHeading>
      <Text style={[Typography.caption, { color: palette.textSecondary }]}>来自已开启渠道的最近快照，用于理解当下；长期结论仍需依据与确认。授权状态以权限面板实时核实为准。</Text>
      {settings.hiddenMode ? <Text style={[Typography.caption, { color: palette.statusWarning }]}>隐身模式已开启，以下仅为已有记录。</Text> : null}
      <View>
        <ListRow title="常驻地与活动地点" description={location ? `${location.city || location.placeName || '已有位置记录'} · ${recordedAt(locationAt)}` : '尚无可用的授权位置记录'} />
        <ListRow title="活动与生活节律" description={motion ? `已记录 ${motion.todaySteps} 步 · ${recordedAt(motionAt)}` : '尚无可用的授权活动记录'} />
        <ListRow title="睡眠与健康摘要" description={health ? `${typeof health.lastNightSleepHours === 'number' ? `最近睡眠 ${health.lastNightSleepHours} 小时` : '已有健康摘要'} · ${recordedAt(snapshot.observedAt?.health)}` : '尚无可用的授权健康记录'} />
        <ListRow title="日程与忙碌状态" description={calendar ? `已有日程摘要 · ${recordedAt(snapshot.observedAt?.calendarHint)}` : '尚无可用的授权日程摘要；可单独选择日历导入日期'} />
        <ListRow title="应用使用摘要" description={apps?.length ? `最近摘要包含 ${apps.length} 项应用 · ${recordedAt(snapshot.localSignals?.updatedAt)}` : '尚无可用的授权应用使用摘要'} />
        <ListRow title="设备状态" description={typeof battery === 'number' ? `最近电量 ${Math.round(battery * 100)}% · 设备快照更新于 ${new Date(snapshot.updatedAt).toLocaleString()}` : '尚无电量实测记录'} last />
      </View>
      <TextButton label="查看与管理感知权限" onPress={sheets.openActivity} />
    </View>
  );
}
