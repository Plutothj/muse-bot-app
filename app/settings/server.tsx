import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Alert, ScrollView, TextInput, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { API_BASE_URL } from '@/src/api/http';
import {
  clearAuthToken,
  hasAuthToken,
  loadAuthToken,
  saveAuthToken,
} from '@/src/services/authToken';

/**
 * Server connection settings.
 *
 * The backend can require a bearer token; without this screen there was no way
 * to supply one from the phone, so a secured deployment simply returned 401 to
 * every request with no explanation.
 */
export default function ServerSettingsScreen() {
  const [token, setToken] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void loadAuthToken().then((value) => setSaved(Boolean(value)));
  }, []);

  async function save() {
    if (!token.trim()) {
      Alert.alert('请输入 Token', 'Token 由服务端的 BOT_API_TOKEN 配置决定。');
      return;
    }
    await saveAuthToken(token);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setSaved(true);
    setToken('');
    Alert.alert('已保存', '之后的请求都会带上这个 Token。');
  }

  async function remove() {
    await clearAuthToken();
    setSaved(false);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
  }

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
      <Card className="border-border bg-card">
        <CardHeader>
          <View className="flex-row items-center justify-between">
            <CardTitle>服务端地址</CardTitle>
            <Badge variant="secondary">
              <Text>{API_BASE_URL.replace(/^https?:\/\//, '')}</Text>
            </Badge>
          </View>
        </CardHeader>
        <CardContent className="gap-2 pt-0">
          <Text className="text-sm text-muted-foreground">
            编译时通过 EXPO_PUBLIC_API_URL 指定，运行时不可修改。
          </Text>
        </CardContent>
      </Card>

      <Card className="border-border bg-card">
        <CardHeader>
          <View className="flex-row items-center justify-between">
            <CardTitle>访问 Token</CardTitle>
            <Badge variant="secondary">
              <Text>{saved ? '已设置' : '未设置'}</Text>
            </Badge>
          </View>
        </CardHeader>
        <CardContent className="gap-3 pt-0">
          <Text className="text-sm text-muted-foreground">
            如果服务端配置了 BOT_API_TOKEN，这里必须填入同样的值，否则所有请求都会返回 401。
            令牌保存在系统安全存储（Android Keystore），不会写进普通配置文件。
          </Text>
          <TextInput
            value={token}
            onChangeText={setToken}
            placeholder="粘贴服务端 Token"
            placeholderTextColor="#9AA0AA"
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            className="rounded-xl border border-border bg-secondary p-3 text-foreground"
          />
          <View className="flex-row gap-2">
            <Button className="flex-1" onPress={save}>
              <Text>保存 Token</Text>
            </Button>
            {hasAuthToken() || saved ? (
              <Button variant="outline" onPress={remove}>
                <Text>清除</Text>
              </Button>
            ) : null}
          </View>
        </CardContent>
      </Card>
    </ScrollView>
  );
}
