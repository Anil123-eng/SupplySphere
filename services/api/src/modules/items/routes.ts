import { Router } from 'express';
import { z } from 'zod';
import { Decimal } from '@prisma/client/runtime/library';
import { prisma } from '../../db';
import { asyncHandler } from '../../lib/asyncHandler';
import { audit } from '../../lib/audit';
import { conflict, notFound } from '../../lib/errors';
import { buildMeta, sendData } from '../../lib/http';
import { paginationArgs, paginationSchema } from '../../lib/pagination';
import { Permissions } from '../../lib/permissions';
import { validate, validatedBody, validatedParams, validatedQuery } from '../../middleware/validate';
import { requirePermission } from '../../middleware/rbac';

const itemSchema = z.object({
  sku: z.string().trim().min(2).max(60).regex(/^[A-Z0-9._-]+$/i),
  name: z.string().trim().min(2).max(180),
  description: z.string().trim().max(1000).optional(),
  type: z.enum(['RAW_MATERIAL', 'COMPONENT', 'FINISHED_GOOD', 'PACKAGING']),
  baseUom: z.string().trim().min(1).max(12),
  standardCost: z.number().min(0).max(1_000_000_000).default(0),
  reorderPoint: z.number().min(0).default(0),
  safetyStock: z.number().min(0).default(0),
  leadTimeDays: z.number().int().min(0).max(365).default(0),
  requiresInspection: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

const listSchema = paginationSchema.extend({
  type: z.enum(['RAW_MATERIAL', 'COMPONENT', 'FINISHED_GOOD', 'PACKAGING']).optional(),
  active: z.enum(['true', 'false']).optional(),
});

const conversionSchema = z.object({
  fromUom: z.string().trim().min(1).max(12),
  toUom: z.string().trim().min(1).max(12),
  factor: z.number().positive(),
});

export const itemsRouter = Router();

itemsRouter.get(
  '/',
  requirePermission(Permissions.ItemRead),
  validate({ query: listSchema }),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<z.infer<typeof listSchema>>(req);
    const where = {
      ...(query.type ? { type: query.type } : {}),
      ...(query.active ? { isActive: query.active === 'true' } : {}),
      ...(query.search
        ? {
            OR: [
              { sku: { contains: query.search, mode: 'insensitive' as const } },
              { name: { contains: query.search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      prisma.item.findMany({
        where,
        ...paginationArgs(query),
        orderBy: { sku: 'asc' },
        include: { conversions: true },
      }),
      prisma.item.count({ where }),
    ]);
    sendData(res, items, { meta: buildMeta(query.page, query.pageSize, total) });
  }),
);

itemsRouter.post(
  '/',
  requirePermission(Permissions.ItemWrite),
  validate({ body: itemSchema }),
  asyncHandler(async (req, res) => {
    const input = validatedBody<z.infer<typeof itemSchema>>(req);
    const item = await prisma.item.create({
      data: {
        ...input,
        standardCost: new Decimal(input.standardCost),
        reorderPoint: new Decimal(input.reorderPoint),
        safetyStock: new Decimal(input.safetyStock),
      },
    });
    await audit(prisma, req, {
      action: 'item.created',
      entityType: 'Item',
      entityId: item.id,
      after: item,
    });
    sendData(res, item, { status: 201 });
  }),
);

itemsRouter.get(
  '/:id',
  requirePermission(Permissions.ItemRead),
  validate({ params: z.object({ id: z.string().uuid() }) }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<{ id: string }>(req);
    const item = await prisma.item.findUnique({
      where: { id },
      include: {
        conversions: true,
        boms: { orderBy: { version: 'desc' }, include: { lines: { include: { component: true } } } },
      },
    });
    if (!item) throw notFound('Item');
    sendData(res, item);
  }),
);

itemsRouter.patch(
  '/:id',
  requirePermission(Permissions.ItemWrite),
  validate({ params: z.object({ id: z.string().uuid() }), body: itemSchema.partial() }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<{ id: string }>(req);
    const before = await prisma.item.findUnique({ where: { id } });
    if (!before) throw notFound('Item');
    const partial = validatedBody<Partial<z.infer<typeof itemSchema>>>(req);
    const item = await prisma.item.update({
      where: { id },
      data: {
        ...partial,
        ...(partial.standardCost !== undefined ? { standardCost: new Decimal(partial.standardCost) } : {}),
        ...(partial.reorderPoint !== undefined ? { reorderPoint: new Decimal(partial.reorderPoint) } : {}),
        ...(partial.safetyStock !== undefined ? { safetyStock: new Decimal(partial.safetyStock) } : {}),
      },
    });
    await audit(prisma, req, {
      action: 'item.updated',
      entityType: 'Item',
      entityId: id,
      before,
      after: item,
    });
    sendData(res, item);
  }),
);

itemsRouter.post(
  '/:id/conversions',
  requirePermission(Permissions.ItemWrite),
  validate({ params: z.object({ id: z.string().uuid() }), body: conversionSchema }),
  asyncHandler(async (req, res) => {
    const { id } = validatedParams<{ id: string }>(req);
    const input = validatedBody<z.infer<typeof conversionSchema>>(req);
    const item = await prisma.item.findUnique({ where: { id } });
    if (!item) throw notFound('Item');
    if (input.fromUom === input.toUom) throw conflict('Conversion units must differ');
    const conversion = await prisma.uomConversion.upsert({
      where: {
        itemId_fromUom_toUom: { itemId: id, fromUom: input.fromUom, toUom: input.toUom },
      },
      create: { itemId: id, ...input, factor: new Decimal(input.factor) },
      update: { factor: new Decimal(input.factor) },
    });
    await audit(prisma, req, {
      action: 'item.uom_conversion_set',
      entityType: 'Item',
      entityId: id,
      after: conversion,
    });
    sendData(res, conversion, { status: 201 });
  }),
);
