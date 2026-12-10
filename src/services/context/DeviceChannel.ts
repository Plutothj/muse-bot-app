import { Platform } from 'react-native';

import { API_BASE_URL } from '@/src/api/http';
import { redactContactNames, redactPII } from '@/src/ai/local/piiRedaction';
import { getCachedToken } from '@/src/services/authToken';
import {
  startDeviceChannelService,
  stopDeviceChannelService,
} from '@/src/services/device/nativeAgent';
import { diagnostics } from '@/src/services/diagnostics';
import { dispatchDeviceTool } from './DeviceToolDispatcher';
import { handleMuseEvent } from './handleMuseEvent';
import { requestDeviceToolApproval } from './requestDeviceToolApproval';
import type { DeviceToolCallRequest } from '@/src/types/context';
import { deviceId } from './deviceIdentity';

export type ChannelState = 'idle' | 'connecting' | 'open' | 'closed';

/**
 * React Native's WebSocket takes a third `options` argument with request
 * headers. The DOM lib in tsconfig only declares the two-argument form, so the
 * constructor is widened here instead of sprinkling casts at the call site.
 */
type RNWebSocketConstructor = new (
  url: string,
  protocols?: string | string[] | null,
  options?: { headers?: Record<string, string> },
) => WebSocket;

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
  private pendingToolResults: Array<{ payload: string; expiresAt: number }> = [];

  private setState(next: ChannelState) {
    this.state = next;
    this.listeners.forEach((listener) => listener(next));
  }

  getState(): ChannelState {
    return this.state;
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
    // A deployment with BOT_API_TOKEN rejects the upgrade with 401. The token
    // must travel on this connection too — chat working over HTTP says nothing
    // about the socket, and without it the phone never registers as online.
    // A header is used instead of `?token=` so the credential stays out of
    // nginx access logs. It is read per attempt: the first connect can race
    // SecureStore hydration and the retry picks the token up.
    const token = getCachedToken();
    let socket: WebSocket;
    try {
      const Open = WebSocket as unknown as RNWebSocketConstructor;
      socket = token
        ? new Open(url, null, { headers: { Authorization: `Bearer ${token}` } })
        : new Open(url, null);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
      this.attempts = 0;
      diagnostics.info('device-channel', '已连接到云端', {
        hasToken: Boolean(token),
        platform: Platform.OS,
      });
      this.setState('open');
      this.startHeartbeat();
      this.flushPendingToolResults();
      this.flushPendingToolResults();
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
          this.reportCallResult(call.callId, {
            ok: result.ok,
            message: redactPII(withNames),
            data: result.data,
          });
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

    socket.onclose = (event) => {
      // A replaced socket (manual reconnect) closes after `this.socket` has
      // already moved on. Ignoring it here keeps the stale close handler from
      // nulling the live socket and spawning a second retry loop.
      if (this.socket !== socket) return;
      this.stopHeartbeat();
      this.socket = null;
      diagnostics.warn('device-channel', '连接已断开', {
        code: event.code,
        reason: event.reason || undefined,
        hadToken: Boolean(getCachedToken()),
        willRetry: !this.manualClose,
      });
      this.setState('closed');
      if (!this.manualClose) this.scheduleReconnect();
    };
  }

  /** Returns the tool's answer (including structured data or error) to the waiting cloud promise. */
  private reportCallResult(
    callId: string,
    result: { ok: boolean; message?: string; error?: string; data?: Record<string, unknown> },
  ) {
    const payload = JSON.stringify({
      type: 'tool_result',
      callId,
      ok: result.ok,
      ...(result.error ? { error: result.error } : {}),
      result: {
        message: result.message ?? result.error ?? '',
        ...(result.data ? { data: result.data } : {}),
      },
    });
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      try {
        this.socket.send(payload);
        return;
      } catch {
        // Fall through to buffer so brief reconnects do not lose answers.
      }
    }
    this.pendingToolResults.push({ payload, expiresAt: Date.now() + 15_000 });
    if (this.pendingToolResults.length > 20) {
      this.pendingToolResults = this.pendingToolResults.slice(-20);
    }
  }

  private flushPendingToolResults(): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    const queue = this.pendingToolResults;
    this.pendingToolResults = [];
    for (const entry of queue) {
      if (entry.expiresAt < now) continue;
      try {
        this.socket.send(entry.payload);
      } catch {
        // Drop if socket failed again.
      }
    }
  }

  /**
   * Drops the current socket and reconnects immediately. Used after the API
   * token changes: the upgrade is authenticated at connect time, so a token
   * saved while a rejected/retrying socket is alive must not wait for backoff.
   */
  reconnect(): void {
    const previous = this.socket;
    this.manualClose = true;
    this.stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    // Null first so the old socket's close handler is treated as stale.
    this.socket = null;
    this.attempts = 0;
    if (previous) {
      try {
        previous.close();
      } catch {
        // Already closed.
      }
    }
    this.manualClose = false;
    this.connect();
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

export function isDeviceChannelConnected(): boolean {
  return deviceChannel.getState() === 'open';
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
