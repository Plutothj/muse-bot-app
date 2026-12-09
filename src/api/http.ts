import { fetch as expoFetch } from 'expo/fetch';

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

let authTokenProvider: () => string | null = () => null;

/** Lets the auth layer register a token getter without importing the store. */
export function setAuthTokenProvider(provider: () => string | null): void {
  authTokenProvider = provider;
}

/** Current bearer token, for callers that build their own request (XHR uploads). */
export function getAuthToken(): string | null {
  return authTokenProvider();
}

function buildHeaders(options: ApiRequestOptions): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };

  if (options.body !== undefined && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }

  const token = options.token ?? authTokenProvider();
  if (token) headers.Authorization = `Bearer ${token}`;

  return headers;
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
    const raw = await response.text().catch(() => '');
    let parsed: unknown = raw;
    try {
      parsed = raw ? JSON.parse(raw) : null;
    } catch {
      // Keep raw text when the body isn't JSON.
    }
    const message =
      typeof parsed === 'object' && parsed && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : `请求失败 (${response.status})`;
    throw new ApiError(message, response.status, parsed);
  }

  if (response.status === 204) return undefined as T;

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    return (await response.text()) as unknown as T;
  }

  return (await response.json()) as T;
}

/** Raw streaming variant used by the AI SDK chat transport. */
export function apiStream(path: string, options: ApiRequestOptions = {}): Promise<Response> {
  const { body, token, signal, ...rest } = options;
  return expoFetch(`${BASE_URL}${path}`, {
    ...rest,
    method: rest.method ?? 'POST',
    headers: {
      ...buildHeaders(options),
      Accept: 'text/event-stream',
    },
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
export function fetchWithAuth(path: string, init: RequestInit = {}): Promise<Response> {
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
  };
  const token = authTokenProvider();
  if (token) headers.Authorization = `Bearer ${token}`;
  // Never set Content-Type for FormData: fetch must add the boundary itself.
  if (init.body instanceof FormData) delete headers['Content-Type'];

  return expoFetch(`${BASE_URL}${path}`, { ...init, headers });
}
