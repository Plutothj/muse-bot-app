import { Platform } from 'react-native';

import { API_BASE_URL } from '@/src/api/http';
import { redactContactNames, redactPII } from '@/src/ai/local/piiRedaction';
import {
  startDeviceChannelService,
  stopDeviceChannelService,
} from '@/src/services/device/nativeAgent';
import { dispatchDeviceTool } from './DeviceToolDispatcher';
import { handleMuseEvent } from './handleMuseEvent';
import { requestDeviceToolApproval } from './requestDeviceToolApproval';
import type { DeviceToolCallRequest } from '@/src/types/context';
import { deviceId } from './deviceIdentity';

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

    // The cloud parks a promise per call and waits for our tool_result frame,
    // so the device id must be stable across reconnects.
    const url = `${API_BASE_URL.replace(/^http/, 'ws')}/v1/ws?deviceId=${encodeURIComponent(deviceId())}&platform=${Platform.OS}`;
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
      // The socket is the only realtime path for approvals and proactive
      // messages. Android reclaims a backgrounded process holding one, so the
      // connection is paired with a foreground service for the whole time it is
      // expected to stay up.
      void startDeviceChannelService();
    };

    socket.onmessage = async (event) => {
      const raw = String(event.data);
      if (raw === 'pong') return;

      let frame: Record<string, unknown>;
      try {
        frame = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return;
      }

      // Server-initiated Muse events (proactive bubbles, plan updates, feed).
      if (frame.type === 'muse_event') {
        handleMuseEvent(frame.event as Record<string, unknown>);
        return;
      }

      if (frame.type !== 'undefined' && typeof frame.tool === 'string') {
        const call = frame as unknown as DeviceToolCallRequest;

        // Sensitive calls become HITL cards — unless the cloud already
        // obtained the approval, in which case asking again would be a double
        // prompt and would block an approved action.
        if (call.requiresUserConfirm && !call.preApproved) {
          await requestDeviceToolApproval(call);
          this.reportCallResult(call.callId, {
            ok: false,
            error: 'pending_user_approval',
          });
          return;
        }

        try {
          const result = await dispatchDeviceTool(call);
          // Tool results are another outbound path: contact numbers, addresses
          // and screenshots must reach the cloud as placeholders. The mapping
          // created here lets the next `send_sms` call restore the real number.
          const withNames =
            call.tool === 'device.search_contact'
              ? redactContactNames(result.message)
              : result.message;
          this.reportCallResult(call.callId, { ...result, message: redactPII(withNames) });
        } catch (error) {
          this.reportCallResult(call.callId, {
            ok: false,
            error: redactPII(error instanceof Error ? error.message : 'dispatch failed'),
          });
        }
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

  /** Returns the tool's answer to the waiting cloud promise. */
  private reportCallResult(
    callId: string,
    result: { ok: boolean; message?: string; error?: string },
  ) {
    try {
      this.socket?.send(
        JSON.stringify({
          type: 'tool_result',
          callId,
          ok: result.ok,
          result: { message: result.message ?? '' },
        }),
      );
    } catch {
      // The cloud call will time out; reconnect replays the next request.
    }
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
    // Tear the foreground service down with the socket: leaving it running
    // shows a permanent "待命" notification with nothing behind it.
    void stopDeviceChannelService();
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
