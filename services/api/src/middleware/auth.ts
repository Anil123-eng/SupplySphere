import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { prisma } from '../db';
import { unauthorized } from '../lib/errors';
import type { AuthContext } from '../types/express';

interface AccessClaims {
  sub: string;
  role: string;
  type: 'access';
}

export const authenticate: RequestHandler = async (req, _res, next) => {
  try {
    const header = req.header('authorization');
    if (!header?.startsWith('Bearer ')) throw unauthorized('Missing bearer token');
    const token = header.slice(7);
    const claims = jwt.verify(token, config.jwtAccessSecret, {
      algorithms: ['HS256'],
    }) as AccessClaims;
    if (claims.type !== 'access') throw unauthorized('Invalid token type');

    const user = await prisma.user.findUnique({
      where: { id: claims.sub },
      include: { warehouseAccess: { select: { warehouseId: true } } },
    });
    if (!user || !user.isActive) throw unauthorized('User is inactive or no longer exists');

    const auth: AuthContext = {
      userId: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      plantId: user.plantId,
      supplierId: user.supplierId,
      department: user.department,
      warehouseIds: user.warehouseAccess.map((access) => access.warehouseId),
    };
    req.auth = auth;
    next();
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      next(unauthorized('Access token expired'));
      return;
    }
    if (error instanceof jwt.JsonWebTokenError) {
      next(unauthorized('Invalid access token'));
      return;
    }
    next(error);
  }
};
