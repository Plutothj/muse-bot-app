import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { UserRound } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { useColorScheme } from '@/components/useColorScheme';
import { apiFetch } from '@/src/api/http';
import { Colors } from '@/src/theme/tokens';

/**
 * User profile card.
 *
 * Shows what Muse knows about the user and how complete it is. Filling a gap
 * here writes the fact at confidence 1.0, so a later model inference cannot
 * overwrite something the user typed themselves.
 *
 * The `ask` copy is the same wording the agent uses in chat, so the user can see
 * exactly what it would have said instead of a bare field label.
 */

type ProfileField = { key: string; label: string; ask: string; why: string; contextual?: boolean };
type Filled = { key: string; label: string; content: string };

type ProfileResponse = {
  completeness: number;
  settled: boolean;
  fields: ProfileField[];
  filled: Filled[];
  missing: ProfileField[];
};

function useProfile() {
  return useQuery({
    queryKey: ['memory-profile'],
    queryFn: () => apiFetch<ProfileResponse>('/v1/memory/profile'),
    staleTime: 10_000,
    retry: 1,
  });
}

export function ProfileCard() {
  const palette = Colors[useColorScheme()];
  const client = useQueryClient();
  const { data } = useProfile();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const save = useMutation({
    mutationFn: (input: { key: string; content: string; label: string }) =>
      apiFetch('/v1/memory/facts', {
        method: 'POST',
        body: {
          factKey: input.key,
          content: `${input.label}：${input.content}`,
          category: 'identity',
          visibility: 'private',
        },
      }),
    onSuccess: () => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setEditing(null);
      setDraft('');
      void client.invalidateQueries({ queryKey: ['memory-profile'] });
      void client.invalidateQueries({ queryKey: ['memory-facts'] });
    },
  });

  const remove = useMutation({
    mutationFn: async (factKey: string) => {
      // The profile reads facts by key; the facts endpoint deletes by id.
      const facts = await apiFetch<{ items?: Array<{ id: string; factKey: string }> }>(
        '/v1/memory/facts',
      );
      const target = (facts.items ?? []).find((item) => item.factKey === factKey);
      if (!target) return;
      await apiFetch(`/v1/memory/facts/${target.id}`, { method: 'DELETE' });
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['memory-profile'] });
      void client.invalidateQueries({ queryKey: ['memory-facts'] });
    },
  });

  if (!data) {
    return (
      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle className="flex-row items-center gap-2">
            <UserRound size={15} color={palette.accentPrimary} />
            <Text className="text-sm text-foreground">关于你</Text>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Text className="text-xs text-muted-foreground">加载中…</Text>
        </CardContent>
      </Card>
    );
  }

  const missingToShow = data.missing.slice(0, 4);

  return (
    <Card className="border-border bg-card">
      <CardHeader>
        <CardTitle className="flex-row items-center gap-2">
          <UserRound size={15} color={palette.accentPrimary} />
          <Text className="text-sm text-foreground">关于你</Text>
          <Text className="ml-auto text-xs text-muted-foreground">{data.completeness}%</Text>
        </CardTitle>
      </CardHeader>
      <CardContent className="gap-3">
        <View className="h-1.5 overflow-hidden rounded-full bg-secondary">
          <View
            className="h-1.5 rounded-full"
            style={{
              width: `${Math.min(100, data.completeness)}%`,
              backgroundColor: palette.accentPrimary,
            }}
          />
        </View>

        {data.filled.length > 0 ? (
          <View className="gap-2">
            {data.filled.map((item) => (
              <View key={item.key} className="flex-row items-center gap-2">
                <Text className="w-20 text-xs text-muted-foreground">{item.label}</Text>
                <Text className="flex-1 text-sm text-foreground" numberOfLines={1}>
                  {item.content}
                </Text>
                <Pressable onPress={() => void remove.mutate(item.key)}>
                  <Text className="text-xs text-destructive">删除</Text>
                </Pressable>
              </View>
            ))}
          </View>
        ) : (
          <Text className="text-xs text-muted-foreground">
            还不知道你的基本情况。可以直接在对话里告诉 Muse，它会自然地问起。
          </Text>
        )}

        {missingToShow.length > 0 ? (
          <View className="gap-2">
            <Text className="text-xs font-semibold text-muted-foreground">可以补充</Text>
            {missingToShow.map((field) => {
              const isEditing = editing === field.key;
              return (
                <View key={field.key} className="gap-2">
                  {isEditing ? (
                    <>
                      <Text className="text-xs text-muted-foreground">{field.ask}</Text>
                      <View className="flex-row gap-2">
                        <TextInput
                          value={draft}
                          onChangeText={setDraft}
                          autoFocus
                          placeholder={field.label}
                          className="flex-1 rounded-lg border border-border px-3 py-2 text-sm text-foreground"
                          onSubmitEditing={() =>
                            draft.trim() &&
                            save.mutate({ key: field.key, content: draft.trim(), label: field.label })
                          }
                        />
                        <Button
                          size="sm"
                          disabled={!draft.trim() || save.isPending}
                          onPress={() =>
                            draft.trim() &&
                            save.mutate({ key: field.key, content: draft.trim(), label: field.label })
                          }>
                          <Text>保存</Text>
                        </Button>
                      </View>
                    </>
                  ) : (
                    <Pressable
                      onPress={() => {
                        setEditing(field.key);
                        setDraft('');
                      }}
                      className="flex-row items-center gap-2">
                      <Badge variant="secondary">
                        <Text>{field.label}</Text>
                      </Badge>
                      <Text className="flex-1 text-xs text-muted-foreground" numberOfLines={1}>
                        {field.why}
                      </Text>
                      <Text className="text-xs" style={{ color: palette.accentPrimary }}>
                        填写
                      </Text>
                    </Pressable>
                  )}
                </View>
              );
            })}
          </View>
        ) : null}

        <Text className="text-xs text-muted-foreground">
          {data.settled
            ? '资料已经够用了，Muse 不会再主动追问。'
            : 'Muse 会在对话里自然地一次问一件事，你不方便回答可以直接跳过。'}
        </Text>
      </CardContent>
    </Card>
  );
}
