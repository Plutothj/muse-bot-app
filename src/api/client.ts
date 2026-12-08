export const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000';

export type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
};

// Placeholder until the app is wired to the backend chat endpoint.
export async function sendChatMessage(text: string): Promise<string> {
  return `收到：${text}（占位回复，待接入 muse-agent）`;
}
