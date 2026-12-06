import type { RequestHandler } from 'express';
import type { ZodTypeAny } from 'zod';
import { unprocessable } from '../lib/errors';

interface Schemas {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

export const validate =
  (schemas: Schemas): RequestHandler =>
  (req, _res, next) => {
    try {
      const validated: NonNullable<typeof req.validated> = {};
      for (const key of ['body', 'query', 'params'] as const) {
        const schema = schemas[key];
        if (!schema) continue;
        const result = schema.safeParse(req[key]);
        if (!result.success) {
          const details = result.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          }));
          throw unprocessable('Request validation failed', details);
        }
        validated[key] = result.data;
      }
      req.validated = { ...(req.validated ?? {}), ...validated };
      next();
    } catch (error) {
      next(error);
    }
  };

export function validatedBody<T>(req: Express.Request): T {
  return req.validated?.body as T;
}

export function validatedQuery<T>(req: Express.Request): T {
  return (req.validated?.query ?? {}) as T;
}

export function validatedParams<T>(req: Express.Request): T {
  return (req.validated?.params ?? {}) as T;
}
