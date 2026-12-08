import { Platform } from 'react-native';

import { API_BASE_URL } from '@/src/api/http';
import { dispatchDeviceTool } from './DeviceToolDispatcher';
import { requestDeviceToolApproval } from './requestDeviceToolApproval';
import type { DeviceToolCallRequest } from '@/src/types/context';

type ChannelState = 'idle' | 'connecting' | 'open' | 'closed';

type Listener = (state: ChannelState) => void;

const HEARTBEAT_MS = 25_000;
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30_000;

class DeviceChannel {
  private socket: WebSocket | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private attempts = 0;
  private manualClose = false;
  private listeners = new Set<Listener>();
  private state: ChannelState = 'idle';

  private setState(next: ChannelState) {
    this.state = next;
    this.listeners.forEach((listener) => listener(next));
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  connect(): void {
    if (Platform.OS === 'web') return;
    if (this.socket && (this.state === 'open' || this.state === 'connecting')) return;

    this.manualClose = false;
    this.setState('connecting');

    const url = `${API_BASE_URL.replace(/^http/, 'ws')}/v1/device-tools`;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
      this.attempts = 0;
      this.setState('open');
      this.startHeartbeat();
    };

    socket.onmessage = async (event) => {
      if (String(event.data) === 'pong') return;
      try {
        const call = JSON.parse(String(event.data)) as DeviceToolCallRequest;

        // Sensitive calls are surfaced as HITL approval cards instead of being
        // executed. The native layer hard-refuses unapproved calls, so dropping
        // them silently (the old behaviour) made these tools unusable.
        if (call.requiresUserConfirm) {
          await requestDeviceToolApproval(call);
          return;
        }

        await dispatchDeviceTool(call);
      } catch {
        // Ignore malformed downlink frames.
      }
    };

    socket.onerror = () => {
      // onclose handles retry scheduling.
    };

    socket.onclose = () => {
      this.stopHeartbeat();
      this.socket = null;
      this.setState('closed');
      if (!this.manualClose) this.scheduleReconnect();
    };
  }

  disconnect(): void {
    this.manualClose = true;
    this.stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.socket?.close();
    this.socket = null;
    this.setState('idle');
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeat = setInterval(() => {
      try {
        this.socket?.send('ping');
      } catch {
        // A failed send will be followed by onclose and a retry.
      }
    }, HEARTBEAT_MS);
  }

  private stopHeartbeat() {
    if (this.heartbeat) {
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
  }

  private scheduleReconnect() {
    if (this.manualClose || this.reconnectTimer) return;
    // Exponential backoff with jitter so reconnects never stampede.
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** this.attempts, RECONNECT_MAX_MS);
    const jitter = Math.random() * 400;
    this.attempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay + jitter);
  }
}

export const deviceChannel = new DeviceChannel();

export function connectDeviceChannel(): void {
  deviceChannel.connect();
}

export function disconnectDeviceChannel(): void {
  deviceChannel.disconnect();
}

/** Dev helper: run a device tool locally to verify the dispatcher wiring. */
export async function simulateDeviceToolCall(
  tool: DeviceToolCallRequest['tool'],
  args: Record<string, unknown> = {},
): Promise<{ ok: boolean; message: string }> {
  return dispatchDeviceTool({
    callId: `dev-${Date.now()}`,
    tool,
    args,
    requiresUserConfirm: false,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
}
