import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db';
import { asyncHandler } from '../../lib/asyncHandler';
import { audit } from '../../lib/audit';
import { badRequest, notFound } from '../../lib/errors';
import { buildMeta, sendData } from '../../lib/http';
import { paginationArgs, paginationSchema } from '../../lib/pagination';
import { validate, validatedBody, validatedParams, validatedQuery } from '../../middleware/validate';
import { requirePermission } from '../../middleware/rbac';
import { Permissions } from '../../lib/permissions';

const supplierSchema = z.object({
  code: z.string().trim().min(2).max(40).regex(/^[A-Z0-9_-]+$/i),
  name: z.string().trim().min(2).max(160),
  contactEmail: z.string().email().max(254),
  contactPhone: z.string().trim().max(40).optional(),
  leadTimeDays: z.number().int().min(0).max(365).default(7),
  status: z.enum(['ACTIVE', 'INACTIVE', 'BLOCKED']).default('ACTIVE'),
  externalId: z.string().max(100).optional(),
});

const listSchema = paginationSchema.extend({
  status: z.enum(['ACTIVE', 'INACTIVE', 'BLOCKED']).optional(),
});

export const suppliersRouter = Router();

suppliersRouter.get(
  '/',
  requirePermission(Permissions.SupplierRead),
  validate({ query: listSchema }),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<z.infer<typeof listSchema>>(req);
    const where = {
      ...(req.auth!.role === 'SUPPLIER' ? { id: req.auth!.supplierId ?? '__none__' } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' as const } },
              { code: { contains: query.search, mode: 'insensitive' as const } },
              { contactEmail: { contains: query.search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const [suppliers, total] = await Promise.all([
      prisma.supplier.findMany({
        where,
        ...paginationArgs(query),
        orderBy: { name: 'asc' },
        include: { _count: { select: { purchaseOrders: true } } },
      }),
      prisma.supplier.count({ where }),
    ]);
    sendData(res, suppliers, { meta: buildMeta(query.page, query.pageSize, total) });
  }),
);

suppliersRouter.post(
  '/',
  requirePermission(Permissions.SupplierWrite),
  validate({ body: supplierSchema }),
  asyncHandler(async (req, res) => {
    const input = validatedBody<z.infer<typeof supplierSchema>>(req);
    if (req.auth!.role === 'SUPPLIER') throw badRequest('Suppliers cannot create suppliers');
    const supplier = await prisma.supplier.create({ data: input });
    await audit(prisma, req, {
      action: 'supplier.created',
      entityType: 'Supplier',
      entityId: supplier.id,
      after: supplier,
    });
    sendData(res, supplier, { status: 201 });
  }),
);

suppliersRouter.get(
  '/:id',
  requirePermission(Permissions.SupplierRead),
  validate({ params: z.object({ id: z.string().uuid() }) }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<{ id: string }>(req);
    if (req.auth!.role === 'SUPPLIER' && req.auth!.supplierId !== id) {
      throw notFound('Supplier');
    }
    const supplier = await prisma.supplier.findUnique({
      where: { id },
      include: {
        purchaseOrders: {
          select: { id: true, number: true, status: true, subtotal: true, expectedDate: true },
          orderBy: { createdAt: 'desc' },
          take: 20,
        },
        _count: { select: { purchaseOrders: true, batches: true } },
      },
    });
    if (!supplier) throw notFound('Supplier');
    sendData(res, supplier);
  }),
);

suppliersRouter.patch(
  '/:id',
  requirePermission(Permissions.SupplierWrite),
  validate({
    params: z.object({ id: z.string().uuid() }),
    body: supplierSchema.partial(),
  }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<{ id: string }>(req);
    if (req.auth!.role === 'SUPPLIER') throw badRequest('Suppliers cannot edit supplier records');
    const before = await prisma.supplier.findUnique({ where: { id } });
    if (!before) throw notFound('Supplier');
    const supplier = await prisma.supplier.update({
      where: { id },
      data: validatedBody<Partial<z.infer<typeof supplierSchema>>>(req),
    });
    await audit(prisma, req, {
      action: 'supplier.updated',
      entityType: 'Supplier',
      entityId: supplier.id,
      before,
      after: supplier,
    });
    sendData(res, supplier);
  }),
);
