import { createHash, randomBytes } from 'node:crypto';
import type { Role } from '@prisma/client';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../../config';
import { prisma } from '../../db';
import { permissionsForRole } from '../../domain/permissions';
import { conflict, unauthorized } from '../../lib/errors';

export const REFRESH_COOKIE = 'ss_refresh';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  plantId: string | null;
  supplierId: string | null;
  department: string | null;
}

const DEFAULT_ROLE: Role = 'WAREHOUSE_OPERATOR';

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function accessTokenFor(user: Pick<SessionUser, 'id' | 'role'>): string {
  return jwt.sign({ sub: user.id, role: user.role, type: 'access' }, config.jwtAccessSecret, {
    algorithm: 'HS256',
    expiresIn: config.accessTokenTtl as jwt.SignOptions['expiresIn'],
    issuer: 'supplysphere-api',
    audience: 'supplysphere-web',
  });
}

async function issueRefreshToken(userId: string, userAgent?: string, ipAddress?: string) {
  const raw = randomBytes(48).toString('base64url');
  const expiresAt = new Date(Date.now() + config.refreshTokenTtlDays * 24 * 60 * 60 * 1000);
  const token = await prisma.refreshToken.create({
    data: {
      userId,
      tokenHash: hashToken(raw),
      expiresAt,
      userAgent: userAgent?.slice(0, 250),
      ipAddress,
    },
  });
  return { raw, token, expiresAt };
}

export async function register(
  email: string,
  password: string,
  name: string,
  userAgent?: string,
  ipAddress?: string,
) {
  const normalizedEmail = email.toLowerCase().trim();
  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) throw conflict('Email already registered');

  const passwordHash = await bcrypt.hash(password, 12);

  let defaultPlant = await prisma.plant.findFirst({
    orderBy: { createdAt: 'asc' },
  });
  if (!defaultPlant) {
    defaultPlant = await prisma.plant.create({
      data: { code: 'DEFAULT', name: 'Default Plant', timezone: 'UTC' },
    });
  }

  const warehouses = await prisma.warehouse.findMany({
    where: { plantId: defaultPlant.id, isActive: true },
    select: { id: true },
  });

  const user = await prisma.$transaction(async (tx) => {
    const createdUser = await tx.user.create({
      data: {
        email: normalizedEmail,
        passwordHash,
        name: name.trim(),
        role: DEFAULT_ROLE,
        plantId: defaultPlant.id,
        isActive: true,
      },
    });

    if (warehouses.length > 0) {
      await tx.userWarehouseAccess.createMany({
        data: warehouses.map((wh) => ({
          userId: createdUser.id,
          warehouseId: wh.id,
        })),
        skipDuplicates: true,
      });
    }

    return tx.user.findUniqueOrThrow({
      where: { id: createdUser.id },
      include: {
        warehouseAccess: { select: { warehouseId: true } },
        plant: { select: { id: true, code: true, name: true } },
        supplier: { select: { id: true, code: true, name: true } },
      },
    });
  });

  const refresh = await issueRefreshToken(user.id, userAgent, ipAddress);

  return {
    accessToken: accessTokenFor(user),
    refreshToken: refresh.raw,
    refreshExpiresAt: refresh.expiresAt,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      plantId: user.plantId,
      supplierId: user.supplierId,
      department: user.department,
      warehouseIds: user.warehouseAccess.map((access) => access.warehouseId),
      permissions: permissionsForRole(user.role),
      plant: user.plant,
      supplier: user.supplier,
    },
  };
}

export async function login(
  email: string,
  password: string,
  userAgent?: string,
  ipAddress?: string,
) {
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
    include: {
      warehouseAccess: { select: { warehouseId: true } },
      plant: { select: { id: true, code: true, name: true } },
      supplier: { select: { id: true, code: true, name: true } },
    },
  });
  if (!user || !user.isActive) throw unauthorized('Invalid email or password');
  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) throw unauthorized('Invalid email or password');

  const refresh = await issueRefreshToken(user.id, userAgent, ipAddress);
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });

  return {
    accessToken: accessTokenFor(user),
    refreshToken: refresh.raw,
    refreshExpiresAt: refresh.expiresAt,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      plantId: user.plantId,
      supplierId: user.supplierId,
      department: user.department,
      warehouseIds: user.warehouseAccess.map((access) => access.warehouseId),
      permissions: permissionsForRole(user.role),
      plant: user.plant,
      supplier: user.supplier,
    },
  };
}

export async function refreshSession(
  rawToken: string | undefined,
  userAgent?: string,
  ipAddress?: string,
) {
  if (!rawToken) throw unauthorized('Refresh token missing');
  const tokenHash = hashToken(rawToken);
  return prisma.$transaction(async (tx) => {
    const stored = await tx.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
            warehouseAccess: { select: { warehouseId: true } },
            plant: { select: { id: true, code: true, name: true } },
            supplier: { select: { id: true, code: true, name: true } },
          },
        },
      },
    });
    if (!stored || stored.revokedAt || stored.expiresAt <= new Date()) {
      throw unauthorized('Refresh token is invalid or expired');
    }
    if (!stored.user.isActive) throw unauthorized('User is inactive');

    const revoked = await tx.refreshToken.updateMany({
      where: { id: stored.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (revoked.count !== 1) throw conflict('Refresh token has already been used');

    const newRaw = randomBytes(48).toString('base64url');
    const newToken = await tx.refreshToken.create({
      data: {
        userId: stored.userId,
        tokenHash: hashToken(newRaw),
        expiresAt: new Date(Date.now() + config.refreshTokenTtlDays * 24 * 60 * 60 * 1000),
        userAgent: userAgent?.slice(0, 250),
        ipAddress,
        replacedById: stored.id,
      },
    });
    await tx.refreshToken.update({
      where: { id: stored.id },
      data: { replacedById: newToken.id },
    });

    return {
      accessToken: accessTokenFor(stored.user),
      refreshToken: newRaw,
      refreshExpiresAt: newToken.expiresAt,
      user: {
        id: stored.user.id,
        email: stored.user.email,
        name: stored.user.name,
        role: stored.user.role,
        plantId: stored.user.plantId,
        supplierId: stored.user.supplierId,
        department: stored.user.department,
        warehouseIds: stored.user.warehouseAccess.map((access) => access.warehouseId),
        permissions: permissionsForRole(stored.user.role),
        plant: stored.user.plant,
        supplier: stored.user.supplier,
      },
    };
  });
}

export async function revokeSession(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  await prisma.refreshToken.updateMany({
    where: { tokenHash: hashToken(rawToken), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
