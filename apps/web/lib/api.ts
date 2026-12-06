import type { ApiEnvelope, SessionUser } from './types';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

let accessToken: string | null = null;
let refreshPromise: Promise<boolean> | null = null;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly details?: unknown,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken() {
  return accessToken;
}

export interface LoginResponse {
  accessToken: string;
  user: SessionUser;
}

export async function loginRequest(email: string, password: string): Promise<LoginResponse> {
  const response = await fetch(`${API_URL}/auth/login`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const payload = (await response.json().catch(() => null)) as
    | ApiEnvelope<LoginResponse>
    | { error?: { code?: string; message?: string; details?: unknown; requestId?: string } }
    | null;
  if (!response.ok || !payload || !('data' in payload)) {
    const error = payload && 'error' in payload ? payload.error : undefined;
    throw new ApiError(
      error?.message ?? 'Unable to sign in',
      response.status,
      error?.code ?? 'NETWORK_ERROR',
      error?.details,
      error?.requestId,
    );
  }
  accessToken = payload.data.accessToken;
  return payload.data;
}

export async function registerRequest(
  email: string,
  password: string,
  fullName: string,
  confirmPassword: string,
): Promise<LoginResponse> {
  const response = await fetch(`${API_URL}/auth/register`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, fullName, confirmPassword }),
  });
  const payload = (await response.json().catch(() => null)) as
    | ApiEnvelope<LoginResponse>
    | { error?: { code?: string; message?: string; details?: unknown; requestId?: string } }
    | null;
  if (!response.ok || !payload || !('data' in payload)) {
    const error = payload && 'error' in payload ? payload.error : undefined;
    throw new ApiError(
      error?.message ?? 'Registration failed',
      response.status,
      error?.code ?? 'NETWORK_ERROR',
      error?.details,
      error?.requestId,
    );
  }
  accessToken = payload.data.accessToken;
  return payload.data;
}

export async function refreshRequest(): Promise<LoginResponse | null> {
  const response = await fetch(`${API_URL}/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
  });
  if (!response.ok) {
    accessToken = null;
    return null;
  }
  const payload = (await response.json()) as ApiEnvelope<LoginResponse>;
  accessToken = payload.data.accessToken;
  return payload.data;
}

async function tryRefresh(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = refreshRequest()
      .then((session) => Boolean(session))
      .catch(() => false)
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
}

function buildUrl(path: string, query?: RequestOptions['query']) {
  const url = new URL(`${API_URL}${path.startsWith('/') ? path : `/${path}`}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  return url.toString();
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, query, headers, ...rest } = options;
  const response = await fetch(buildUrl(path, query), {
    ...rest,
    credentials: 'include',
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      ...(headers ?? {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (response.status === 401 && !path.startsWith('/auth/')) {
    const refreshed = await tryRefresh();
    if (refreshed) {
      return apiRequest<T>(path, { ...options, headers });
    }
  }

  const text = await response.text();
  const payload = text ? (JSON.parse(text) as ApiEnvelope<T> & { error?: unknown }) : null;
  if (!response.ok) {
    const error = (payload as { error?: { message?: string; code?: string; details?: unknown; requestId?: string } })
      ?.error;
    throw new ApiError(
      error?.message ?? `Request failed with status ${response.status}`,
      response.status,
      error?.code ?? 'REQUEST_FAILED',
      error?.details,
      error?.requestId,
    );
  }
  return payload as T;
}

export async function apiData<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const payload = await apiRequest<ApiEnvelope<T>>(path, options);
  return payload.data;
}

export async function apiEnvelope<T>(path: string, options: RequestOptions = {}): Promise<ApiEnvelope<T>> {
  return apiRequest<ApiEnvelope<T>>(path, options);
}

export async function downloadCsv(path: string, filename: string): Promise<void> {
  const response = await fetch(buildUrl(path), {
    credentials: 'include',
    headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {},
  });
  if (!response.ok) throw new ApiError('Unable to export CSV', response.status, 'EXPORT_FAILED');
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export async function uploadCsv(path: string, csv: string): Promise<unknown> {
  const response = await fetch(buildUrl(path), {
    method: 'POST',
    credentials: 'include',
    headers: {
      'content-type': 'text/csv',
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
    },
    body: csv,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (payload as { error?: { message?: string; code?: string; details?: unknown } })?.error;
    throw new ApiError(
      error?.message ?? 'CSV import failed',
      response.status,
      error?.code ?? 'IMPORT_FAILED',
      error?.details,
    );
  }
  return payload;
}

export async function logoutRequest(): Promise<void> {
  await fetch(`${API_URL}/auth/logout`, {
    method: 'POST',
    credentials: 'include',
  }).catch(() => undefined);
  accessToken = null;
}

export { API_URL };
