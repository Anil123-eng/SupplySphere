import type { RequestHandler } from 'express';
import { hasPermission, type Permission } from '../domain/permissions';
import { forbidden, unauthorized } from '../lib/errors';

export const requirePermission =
  (...required: Permission[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.auth) {
      next(unauthorized());
      return;
    }
    const allowed = required.every((permission) => hasPermission(req.auth!.role, permission));
    if (!allowed) {
      next(forbidden(`Missing required permission: ${required.join(', ')}`));
      return;
    }
    next();
  };
