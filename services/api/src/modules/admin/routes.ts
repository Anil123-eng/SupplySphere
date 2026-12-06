import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { Decimal } from '@prisma/client/runtime/library';
import { z } from 'zod';
import { prisma } from '../../db';
import { asyncHandler } from '../../lib/asyncHandler';
import { audit } from '../../lib/audit';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { buildMeta, sendData } from '../../lib/http';
import { paginationArgs, paginationSchema } from '../../lib/pagination';
import { Permissions } from '../../lib/permissions';
import { validate, validatedBody, validatedParams, validatedQuery } from '../../middleware/validate';
import { requirePermission } from '../../middleware/rbac';

const roleEnum = z.enum([
  'SUPER_ADMIN',
  'PROCUREMENT_OFFICER',
  'SUPPLIER',
  'WAREHOUSE_OPERATOR',
  'PRODUCTION_PLANNER',
  'QUALITY_INSPECTOR',
  'FINANCE_OFFICER',
]);

const userSchema = z.object({
  email: z.string().email().max(254),
  name: z.string().trim().min(2).max(120),
  password: z.string().min(12).max(200),
  role: roleEnum,
  plantId: z.string().uuid().optional(),
  supplierId: z.string().uuid().optional(),
  department: z.string().trim().max(80).optional(),
  warehouseIds: z.array(z.string().uuid()).max(50).default([]),
});

const approvalLimitSchema = z.object({
  role: roleEnum,
  plantId: z.string().uuid().optional(),
  maxAmount: z.number().min(0),
  currency: z.string().length(3).default('USD'),
});

const auditQuery = paginationSchema.extend({
  entityType: z.string().max(80).optional(),
  entityId: z.string().max(80).optional(),
  action: z.string().max(120).optional(),
  actorId: z.string().uuid().optional(),
});

export const adminRouter = Router();

adminRouter.get(
  '/users',
  requirePermission(Permissions.AdminUsers),
  validate({ query: paginationSchema }),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<z.infer<typeof paginationSchema>>(req);
    const where = query.search
      ? {
          OR: [
            { email: { contains: query.search, mode: 'insensitive' as const } },
            { name: { contains: query.search, mode: 'insensitive' as const } },
          ],
        }
      : {};
    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        ...paginationArgs(query),
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          plantId: true,
          supplierId: true,
          department: true,
          isActive: true,
          lastLoginAt: true,
          createdAt: true,
          warehouseAccess: { select: { warehouseId: true } },
        },
      }),
      prisma.user.count({ where }),
    ]);
    sendData(res, users, { meta: buildMeta(query.page, query.pageSize, total) });
  }),
);

adminRouter.post(
  '/users',
  requirePermission(Permissions.AdminUsers),
  validate({ body: userSchema }),
  asyncHandler(async (req, res) => {
    const input = validatedBody<z.infer<typeof userSchema>>(req);
    if (input.role === 'SUPPLIER' && !input.supplierId) {
      throw badRequest('Supplier users require supplierId');
    }
    if (input.role !== 'SUPPLIER' && !input.plantId) {
      throw badRequest('Internal users require plantId');
    }
    const passwordHash = await bcrypt.hash(input.password, 12);
    const user = await prisma.user.create({
      data: {
        email: input.email.toLowerCase(),
        name: input.name,
        passwordHash,
        role: input.role,
        plantId: input.plantId,
        supplierId: input.supplierId,
        department: input.department,
        warehouseAccess: {
          create: input.warehouseIds.map((warehouseId) => ({ warehouseId })),
        },
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        plantId: true,
        supplierId: true,
        warehouseAccess: { select: { warehouseId: true } },
      },
    });
    await audit(prisma, req, {
      action: 'user.created',
      entityType: 'User',
      entityId: user.id,
      plantId: user.plantId,
      after: { email: user.email, role: user.role },
    });
    sendData(res, user, { status: 201 });
  }),
);

adminRouter.patch(
  '/users/:id',
  requirePermission(Permissions.AdminUsers),
  validate({
    params: z.object({ id: z.string().uuid() }),
    body: z.object({ isActive: z.boolean().optional(), name: z.string().trim().min(2).max(120).optional() }),
  }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<{ id: string }>(req);
    const input = validatedBody<{ isActive?: boolean; name?: string }>(req);
    const before = await prisma.user.findUnique({ where: { id } });
    if (!before) throw notFound('User');
    if (before.id === req.auth!.userId && input.isActive === false) {
      throw conflict('You cannot deactivate your own account');
    }
    const user = await prisma.user.update({
      where: { id },
      data: input,
      select: { id: true, email: true, name: true, role: true, isActive: true },
    });
    await audit(prisma, req, {
      action: 'user.updated',
      entityType: 'User',
      entityId: id,
      plantId: before.plantId,
      before: { isActive: before.isActive, name: before.name },
      after: input,
    });
    sendData(res, user);
  }),
);

adminRouter.get(
  '/approval-limits',
  requirePermission(Permissions.AdminUsers),
  asyncHandler(async (_req, res) => {
    const limits = await prisma.approvalLimit.findMany({
      orderBy: [{ role: 'asc' }, { maxAmount: 'asc' }],
      include: { plant: { select: { id: true, code: true, name: true } } },
    });
    sendData(res, limits);
  }),
);

adminRouter.put(
  '/approval-limits',
  requirePermission(Permissions.AdminUsers),
  validate({ body: approvalLimitSchema }),
  asyncHandler(async (req, res) => {
    const input = validatedBody<z.infer<typeof approvalLimitSchema>>(req);
    const existing = await prisma.approvalLimit.findFirst({
      where: { role: input.role, plantId: input.plantId ?? null },
    });
    const limit = existing
      ? await prisma.approvalLimit.update({
          where: { id: existing.id },
          data: { maxAmount: new Decimal(input.maxAmount), currency: input.currency.toUpperCase() },
        })
      : await prisma.approvalLimit.create({
          data: {
            role: input.role,
            plantId: input.plantId,
            maxAmount: new Decimal(input.maxAmount),
            currency: input.currency.toUpperCase(),
          },
        });
    await audit(prisma, req, {
      action: existing ? 'approval_limit.updated' : 'approval_limit.created',
      entityType: 'ApprovalLimit',
      entityId: limit.id,
      plantId: limit.plantId,
      after: limit,
    });
    sendData(res, limit, { status: existing ? 200 : 201 });
  }),
);

adminRouter.get(
  '/audit',
  requirePermission(Permissions.AuditRead),
  validate({ query: auditQuery }),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<z.infer<typeof auditQuery>>(req);
    const where = {
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
      ...(query.action ? { action: { contains: query.action, mode: 'insensitive' as const } } : {}),
      ...(query.actorId ? { actorId: query.actorId } : {}),
    };
    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        ...paginationArgs(query),
        orderBy: { createdAt: 'desc' },
      }),
      prisma.auditLog.count({ where }),
    ]);
    sendData(res, logs, { meta: buildMeta(query.page, query.pageSize, total) });
  }),
);

adminRouter.get(
  '/webhooks',
  requirePermission(Permissions.AdminJobs),
  validate({ query: paginationSchema }),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<z.infer<typeof paginationSchema>>(req);
    const [events, total] = await Promise.all([
      prisma.webhookEvent.findMany({
        ...paginationArgs(query),
        orderBy: { createdAt: 'desc' },
      }),
      prisma.webhookEvent.count(),
    ]);
    sendData(res, events, { meta: buildMeta(query.page, query.pageSize, total) });
  }),
);
