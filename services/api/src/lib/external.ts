import { createHmac } from 'node:crypto';
import { config } from '../config';
import { logger } from '../logger';

export class ExternalServiceError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryable: boolean,
    readonly body?: string,
  ) {
    super(message);
    this.name = 'ExternalServiceError';
  }
}

export interface RetryOptions {
  maxAttempts?: number;
  timeoutMs?: number;
  baseDelayMs?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function signPayload(payload: string, timestamp: string): string {
  return createHmac('sha256', config.integrationHmacSecret)
    .update(`${timestamp}.${payload}`)
    .digest('hex');
}

export function verifySignature(payload: string, timestamp: string, signature: string): boolean {
  const expected = signPayload(payload, timestamp);
  if (expected.length !== signature.length) return false;
  let mismatch = 0;
  for (let i = 0; i < expected.length; i += 1) {
    mismatch |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  }
  return mismatch === 0;
}

/**
 * Calls an external service with a hard timeout, HMAC authentication and
 * bounded exponential backoff. Only network failures and 5xx responses are
 * retried; non-idempotent 4xx responses are returned immediately.
 */
export async function resilientJsonRequest<T>(
  url: string,
  init: RequestInit & { idempotencyKey?: string },
  options: RetryOptions = {},
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? config.integrationMaxRetries;
  const timeoutMs = options.timeoutMs ?? config.integrationTimeoutMs;
  const baseDelay = options.baseDelayMs ?? 200;
  const body = typeof init.body === 'string' ? init.body : '';
  const timestamp = String(Date.now());
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'content-type': 'application/json',
          'x-request-timestamp': timestamp,
          'x-signature': signPayload(body, timestamp),
          ...(init.idempotencyKey ? { 'idempotency-key': init.idempotencyKey } : {}),
          ...(config.pythonServiceToken ? { 'x-service-token': config.pythonServiceToken } : {}),
          ...(init.headers ?? {}),
        },
      });
      const text = await response.text();
      if (!response.ok) {
        const retryable = response.status >= 500 || response.status === 429;
        throw new ExternalServiceError(
          `External service returned ${response.status}`,
          response.status,
          retryable,
          text.slice(0, 1000),
        );
      }
      if (!text) return {} as T;
      return JSON.parse(text) as T;
    } catch (error) {
      lastError = error;
      const retryable =
        !(error instanceof ExternalServiceError) || error.retryable || error.status === 0;
      logger.warn({ err: error, attempt, maxAttempts, url }, 'external request failed');
      if (!retryable || attempt === maxAttempts) break;
      await sleep(baseDelay * 2 ** (attempt - 1));
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('External request failed with an unknown error');
}
