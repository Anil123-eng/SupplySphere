import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config';
import { prisma } from '../../db';
import { permissionsForRole } from '../../domain/permissions';
import { asyncHandler } from '../../lib/asyncHandler';
import { sendData } from '../../lib/http';
import { validate, validatedBody } from '../../middleware/validate';
import { authenticate } from '../../middleware/auth';
import { loginRateLimit } from '../../middleware/rateLimit';
import { login, REFRESH_COOKIE, refreshSession, revokeSession } from './service';

const cookieOptions = {
  httpOnly: true,
  secure: config.isProduction,
  sameSite: 'lax' as const,
  path: '/api/v1/auth',
  maxAge: config.refreshTokenTtlDays * 24 * 60 * 60 * 1000,
};

const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(200),
});

export const authRouter = Router();

authRouter.post(
  '/login',
  loginRateLimit,
  validate({ body: loginSchema }),
  asyncHandler(async (req, res) => {
    const { email, password } = validatedBody<z.infer<typeof loginSchema>>(req);
    const session = await login(email, password, req.get('user-agent'), req.ip);
    res.cookie(REFRESH_COOKIE, session.refreshToken, cookieOptions);
    sendData(res, {
      accessToken: session.accessToken,
      user: session.user,
    });
  }),
);

authRouter.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const raw = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    const session = await refreshSession(raw, req.get('user-agent'), req.ip);
    res.cookie(REFRESH_COOKIE, session.refreshToken, cookieOptions);
    sendData(res, { accessToken: session.accessToken, user: session.user });
  }),
);

authRouter.post(
  '/logout',
  asyncHandler(async (req, res) => {
    await revokeSession(req.cookies?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, { ...cookieOptions, maxAge: undefined });
    sendData(res, { loggedOut: true });
  }),
);

authRouter.get(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: req.auth!.userId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        plantId: true,
        supplierId: true,
        department: true,
        plant: { select: { id: true, code: true, name: true } },
        supplier: { select: { id: true, code: true, name: true } },
        warehouseAccess: { select: { warehouseId: true } },
      },
    });
    sendData(res, {
      ...user,
      warehouseIds: user.warehouseAccess.map((access) => access.warehouseId),
      permissions: permissionsForRole(user.role),
      warehouseAccess: undefined,
    });
  }),
);
