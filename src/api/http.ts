import { fetch as expoFetch } from 'expo/fetch';
import { getCachedToken, loadAuthToken } from '@/src/services/authToken';

// Default targets the Android emulator's host loopback. `localhost` would point
// at the emulator itself, which is the most common cause of "API unreachable"
// during local development.
const BASE_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://10.0.2.2:3000';
const DEFAULT_TIMEOUT_MS = 20_000;

export const API_BASE_URL = BASE_URL;

/** Thrown for any non-2xx response so callers can branch on status. */
export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(message: string, status: number, body?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

export class TimeoutError extends Error {
  constructor(message = '请求超时') {
    super(message);
    this.name = 'TimeoutError';
  }
}

type ApiRequestOptions = Omit<RequestInit, 'body'> & {
  body?: unknown;
  timeoutMs?: number;
  token?: string | null;
  signal?: AbortSignal;
};

// Authentication must work before RootLayout's effect registers a provider:
// child query effects and background notification handlers can run first.
let authTokenProvider: () => string | null = getCachedToken;

/** Lets the auth layer register a token getter without importing the store. */
export function setAuthTokenProvider(provider: () => string | null): void {
  authTokenProvider = provider;
}

/** Current bearer token, for callers that build their own request (XHR uploads). */
export function getAuthToken(): string | null {
  return authTokenProvider();
}

function buildHeaders(options: ApiRequestOptions): Headers {
  // The AI SDK may pass a Headers instance or a tuple list. Object spreading
  // either silently loses headers and can duplicate differently-cased keys.
  const headers = new Headers(options.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');

  if (options.body !== undefined && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const token = options.token === undefined ? authTokenProvider() : options.token;
  if (token) headers.set('Authorization', `Bearer ${token}`);

  return headers;
}

export function isAuthError(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('status' in error)) return false;
  return error.status === 401 || error.status === 403;
}

/** Parse failures before an SDK can render the raw JSON response as text. */
export async function responseApiError(
  response: Response,
  token: string | null = authTokenProvider(),
): Promise<ApiError> {
  const raw = await response.text().catch(() => '');
  let parsed: unknown = raw;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    // Keep the body for diagnostics; it is not necessarily JSON.
  }
  let message =
    typeof parsed === 'object' && parsed && 'error' in parsed
      ? String((parsed as { error: unknown }).error)
      : `请求失败 (${response.status})`;
  if (response.status === 401) {
    message = token
      ? '访问令牌无效或已过期，请前往「设置 → 系统与诊断 → 服务器」更新 Token 后重试。'
      : '尚未配置访问令牌，请前往「设置 → 系统与诊断 → 服务器」保存 Token 后重试。';
  } else if (response.status === 403) {
    message = '当前访问令牌无权执行此操作，请检查服务端权限。';
  }
  return new ApiError(message, response.status, parsed);
}

function buildBody(options: ApiRequestOptions): BodyInit | undefined {
  if (options.body === undefined) return undefined;
  if (options.body instanceof FormData) return options.body as unknown as BodyInit;
  return JSON.stringify(options.body);
}

/**
 * Single HTTP entry point for the app.
 * `expo/fetch` is used everywhere (including SSE) because it supports
 * streaming ReadableStream on native, unlike XHR-based clients.
 */
export async function apiFetch<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  await loadAuthToken();
  const { body, timeoutMs = DEFAULT_TIMEOUT_MS, token, signal, ...rest } = options;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  let response: Response;
  try {
    response = await expoFetch(`${BASE_URL}${path}`, {
      ...rest,
      headers: buildHeaders(options),
      body: buildBody(options),
      signal: controller.signal,
    });
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw new TimeoutError();
    throw error;
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    throw await responseApiError(response, options.token === undefined ? authTokenProvider() : options.token);
  }

  if (response.status === 204) return undefined as T;

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    return (await response.text()) as unknown as T;
  }

  return (await response.json()) as T;
}

/** Raw streaming variant used by the AI SDK chat transport. */
export async function apiStream(path: string, options: ApiRequestOptions = {}): Promise<Response> {
  await loadAuthToken();
  const { body, token, signal, ...rest } = options;
  const headers = buildHeaders(options);
  headers.set('Accept', 'text/event-stream');
  return expoFetch(`${BASE_URL}${path}`, {
    ...rest,
    method: rest.method ?? 'POST',
    headers,
    body: buildBody(options),
    signal,
  });
}


/**
 * Raw authenticated fetch, for binary and multipart endpoints.
 *
 * `apiFetch` assumes JSON in both directions, which breaks on audio streams and
 * FormData uploads. This returns the untouched Response so callers can read
 * `.arrayBuffer()` (TTS) or `.json()` (ASR) themselves.
 */
export async function fetchWithAuth(path: string, init: RequestInit = {}): Promise<Response> {
  await loadAuthToken();
  const headers = new Headers(init.headers);
  const token = authTokenProvider();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  // Never set Content-Type for FormData: fetch must add the boundary itself.
  if (init.body instanceof FormData) headers.delete('Content-Type');

  return expoFetch(`${BASE_URL}${path}`, { ...init, headers });
}
