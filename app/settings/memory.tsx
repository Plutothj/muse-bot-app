import { Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';

const initialFacts = [
  { id: 'f1', category: '偏好', text: '喜欢在东京做 bot 项目，常喝冰美式。' },
  { id: 'f2', category: '人际关系', text: '老王住在上海，上次联系是 3 周前。' },
  { id: 'f3', category: '日程习惯', text: '每周日 10:00 检查下周行程。' },
  { id: 'f4', category: '当前项目', text: '项目代号「紫水晶-42」，目标 7×24 个人助理。' },
];

const rawMemory = `# MEMORY.md

## 偏好
- 喜欢在东京做 bot 项目，常喝冰美式。

## 人际关系
- 老王住在上海，上次联系是 3 周前。

## 当前项目
- 项目代号「紫水晶-42」，目标 7×24 个人助理。`;

export default function MemoryScreen() {
  const [facts, setFacts] = useState(initialFacts);
  const [rawMode, setRawMode] = useState(false);

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
      <View className="flex-row items-center justify-between">
        <Text className="text-sm text-muted-foreground">Muse 记住的关于你的事实</Text>
        <View className="flex-row items-center gap-2">
          <Text className="text-sm text-muted-foreground">原始 Markdown</Text>
          <Switch checked={rawMode} onCheckedChange={setRawMode} />
        </View>
      </View>

      {rawMode ? (
        <Card className="border-border bg-card">
          <CardHeader>
            <CardTitle>MEMORY.md</CardTitle>
          </CardHeader>
          <CardContent>
            <Text className="font-mono text-xs leading-5 text-muted-foreground">{rawMemory}</Text>
          </CardContent>
        </Card>
      ) : (
        facts.map((fact) => (
          <Card key={fact.id} className="border-border bg-card">
            <CardContent className="flex-row items-start gap-3 pt-0">
              <View className="flex-1 gap-1">
                <Badge variant="secondary" className="self-start">
                  <Text>{fact.category}</Text>
                </Badge>
                <Text className="text-sm text-foreground">{fact.text}</Text>
              </View>
              <Button
                variant="ghost"
                size="icon"
                onPress={() => setFacts((current) => current.filter((item) => item.id !== fact.id))}>
                <Trash2 size={16} className="text-destructive" />
              </Button>
            </CardContent>
          </Card>
        ))
      )}

      <Button
        variant="destructive"
        onPress={() => {
          setFacts([]);
        }}>
        <Text>重置全部记忆</Text>
      </Button>
    </ScrollView>
  );
}
