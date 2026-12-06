import type { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { notFound } from './errors';

type Db = Prisma.TransactionClient | typeof prisma;

export async function getWarehouse(id: string, db: Db = prisma) {
  const warehouse = await db.warehouse.findUnique({ where: { id }, include: { plant: true } });
  if (!warehouse) throw notFound('Warehouse');
  return warehouse;
}

export async function getBin(id: string, db: Db = prisma) {
  const bin = await db.bin.findUnique({ where: { id }, include: { warehouse: true } });
  if (!bin) throw notFound('Bin');
  return bin;
}

export async function getItem(id: string, db: Db = prisma) {
  const item = await db.item.findUnique({ where: { id } });
  if (!item) throw notFound('Item');
  return item;
}

export async function getSupplier(id: string, db: Db = prisma) {
  const supplier = await db.supplier.findUnique({ where: { id } });
  if (!supplier) throw notFound('Supplier');
  return supplier;
}
