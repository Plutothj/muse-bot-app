import { useState } from 'react';
import { Text, View } from 'react-native';

import { ListRow, ProgressBar, SectionHeading, TextButton, Typography, useSpecPalette } from '@/src/components/ui/spec';
import { presentProfile, type ProfileResponse } from '@/src/services/memoryPresentation';
import type { MemoryNode } from '@/src/services/memoryGraphModel';

const GROUP_LABELS: Record<string, string> = {
  identity: '基本画像', relationships: '家人与重要关系', routine: '生活节律', wellbeing: '健康与饮食',
  work: '工作与长期目标', interests: '兴趣与休闲', communication: '沟通与个人边界',
};

export function MemoryProfilePanel({ profile, onSelect, onOpenArchive }: { profile?: ProfileResponse; onSelect: (node: MemoryNode) => void; onOpenArchive: () => void }) {
  const palette = useSpecPalette();
  const [expanded, setExpanded] = useState(false);
  const visible = presentProfile(profile);
  const missing = expanded ? visible.missing : visible.missing.slice(0, 4);
  const groups = [...new Set(missing.map((field) => field.group ?? 'identity'))];
  return (
    <View style={{ gap: 14 }}>
      <SectionHeading>Muse 正在了解你</SectionHeading>
      <Text style={[Typography.bodyChat, { color: palette.textSecondary }]}>已了解 {visible.filled.length} 项画像。你可以主动补充，也可以在日常聊天中慢慢让 Muse 认识你；所有拓展字段都可留空。</Text>
      <Text style={[Typography.caption, { color: palette.textSecondary }]}>基础画像 {profile?.completeness ?? 0}% · 不计入可选的拓展字段</Text>
      <ProgressBar progress={profile?.completeness ?? 0} height={4} />
      {visible.ambiguousKeys.size ? <View style={{ gap: 8 }}><Text style={[Typography.caption, { color: palette.statusWarning }]}>部分旧画像共用同一存储位置，暂时不能独立修改，避免影响其他记忆。</Text><TextButton label="核对原始 Markdown" onPress={onOpenArchive} /></View> : null}
      {groups.map((group) => (
        <View key={group}>
          <Text style={[Typography.caption, { color: palette.textSecondary }]}>{GROUP_LABELS[group] ?? group}</Text>
          {missing.filter((field) => (field.group ?? 'identity') === group).map((field) => (
            <ListRow key={field.id} title={field.label} description={field.why || '还不了解 · 可选'} value="补充" onPress={field.editable ? () => onSelect({
              id: `profile:${field.id}`, category: field.category ?? 'identity', title: field.label, body: '', editable: true,
              profile: { key: field.key, label: field.label, content: '', editable: true },
            }) : undefined} />
          ))}
        </View>
      ))}
      {visible.missing.length > 4 ? <TextButton label={expanded ? '收起待了解的字段' : `查看全部 ${visible.missing.length} 项可选字段`} onPress={() => setExpanded((value) => !value)} /> : null}
    </View>
  );
}
