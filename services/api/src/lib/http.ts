import type { Response } from 'express';

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export function sendData<T>(
  res: Response,
  data: T,
  options: { status?: number; meta?: PageMeta | Record<string, unknown>; headers?: Record<string, string> } = {},
): Response {
  if (options.headers) {
    for (const [key, value] of Object.entries(options.headers)) res.setHeader(key, value);
  }
  return res.status(options.status ?? 200).json({ data, ...(options.meta ? { meta: options.meta } : {}) });
}

export function buildMeta(page: number, pageSize: number, total: number): PageMeta {
  return { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}
