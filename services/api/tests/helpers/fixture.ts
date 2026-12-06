/**
 * Shared fixtures for API integration tests.
 *
 * The tests exercise the real Express application against a real PostgreSQL
 * database. Only the external Python services and third-party HTTP APIs are
 * out of scope; every route under test (receipts, reservations, production,
 * quality, dispatch, traceability) runs its production code path.
 */
import jwt from 'jsonwebtoken';
import { Prisma, type Role } from '@prisma/client';
import { prisma } from '../../src/db';
import { createApp } from '../../src/app';
import { documentNumber } from '../../src/lib/ids';

export const app = createApp();

let sequence = 0;
export function unique(prefix: string): string {
  sequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${sequence.toString(36)}`;
}

export function tokenFor(userId: string): string {
  return jwt.sign(
    { sub: userId, role: 'SUPER_ADMIN', type: 'access' },
    process.env.JWT_ACCESS_SECRET!,
    { algorithm: 'HS256', expiresIn: '1h' },
  );
}

export function bearer(userId: string): string {
  return `Bearer ${tokenFor(userId)}`;
}

export async function truncateAll(): Promise<void> {
  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;
  if (tables.length === 0) return;
  const list = tables.map((table) => `"${table.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

export interface Fixture {
  plant: Awaited<ReturnType<typeof prisma.plant.create>>;
  warehouse: Awaited<ReturnType<typeof prisma.warehouse.create>>;
  bin: Awaited<ReturnType<typeof prisma.bin.create>>;
  fgBin: Awaited<ReturnType<typeof prisma.bin.create>>;
  supplier: Awaited<ReturnType<typeof prisma.supplier.create>>;
  rawItem: Awaited<ReturnType<typeof prisma.item.create>>;
  componentItem: Awaited<ReturnType<typeof prisma.item.create>>;
  finishedItem: Awaited<ReturnType<typeof prisma.item.create>>;
  users: Record<'admin' | 'planner' | 'operator' | 'inspector' | 'buyer', { id: string; email: string }>;
}

export async function createFixture(): Promise<Fixture> {
  const plant = await prisma.plant.create({
    data: { code: unique('PLT'), name: 'Pune Assembly Plant' },
  });
  const warehouse = await prisma.warehouse.create({
    data: { plantId: plant.id, code: unique('WH'), name: 'Raw & Components', type: 'RAW' },
  });
  const bin = await prisma.bin.create({
    data: { warehouseId: warehouse.id, code: 'A-01', zone: 'A' },
  });
  const fgBin = await prisma.bin.create({
    data: { warehouseId: warehouse.id, code: 'F-01', zone: 'F' },
  });
  const supplier = await prisma.supplier.create({
    data: {
      code: unique('SUP'),
      name: 'Deccan Metals Pvt Ltd',
      contactEmail: 'sales@deccan.test',
      leadTimeDays: 5,
    },
  });

  const rawItem = await prisma.item.create({
    data: {
      sku: unique('RAW-AL'),
      name: 'Aluminium 6061 Billet',
      type: 'RAW_MATERIAL',
      baseUom: 'KG',
      standardCost: 4.5,
      reorderPoint: 20,
      safetyStock: 5,
      requiresInspection: true,
    },
  });
  const componentItem = await prisma.item.create({
    data: {
      sku: unique('CMP-BOLT'),
      name: 'M6 Stainless Bolt',
      type: 'COMPONENT',
      baseUom: 'PCS',
      standardCost: 0.35,
    },
  });
  const finishedItem = await prisma.item.create({
    data: {
      sku: unique('FG-FRAME'),
      name: '700C Gravel Frame',
      type: 'FINISHED_GOOD',
      baseUom: 'EA',
      standardCost: 120,
    },
  });

  const makeUser = async (role: Role, suffix: string, warehouseScoped = false) => {
    const user = await prisma.user.create({
      data: {
        email: `${suffix}-${sequence}@supplysphere.test`,
        passwordHash: 'not-used-in-tests',
        name: `${suffix} user`,
        role,
        plantId: role === 'SUPPLIER' ? null : plant.id,
        supplierId: role === 'SUPPLIER' ? supplier.id : null,
      },
    });
    if (warehouseScoped) {
      await prisma.userWarehouseAccess.create({
        data: { userId: user.id, warehouseId: warehouse.id },
      });
    }
    return { id: user.id, email: user.email };
  };

  const users = {
    admin: await makeUser('SUPER_ADMIN', 'admin'),
    planner: await makeUser('PRODUCTION_PLANNER', 'planner'),
    operator: await makeUser('WAREHOUSE_OPERATOR', 'operator', true),
    inspector: await makeUser('QUALITY_INSPECTOR', 'inspector'),
    buyer: await makeUser('PROCUREMENT_OFFICER', 'buyer'),
  };

  return { plant, warehouse, bin, fgBin, supplier, rawItem, componentItem, finishedItem, users };
}

export async function createApprovedPurchaseOrder(
  fixture: Fixture,
  options: { itemId: string; quantity: number; unitCost?: number; uom?: string },
) {
  const unitCost = options.unitCost ?? Number((options.itemId === fixture.rawItem.id ? 4.5 : 0.35).toFixed(2));
  return prisma.purchaseOrder.create({
    data: {
      number: documentNumber('PO'),
      supplierId: fixture.supplier.id,
      plantId: fixture.plant.id,
      warehouseId: fixture.warehouse.id,
      status: 'APPROVED',
      currency: 'USD',
      subtotal: new Prisma.Decimal(options.quantity * unitCost),
      requestedById: fixture.users.buyer.id,
      approvedById: fixture.users.admin.id,
      approvedAt: new Date(),
      lines: {
        create: {
          itemId: options.itemId,
          quantity: new Prisma.Decimal(options.quantity),
          uom: options.uom ?? 'KG',
          unitCost: new Prisma.Decimal(unitCost),
          lineTotal: new Prisma.Decimal(options.quantity * unitCost),
        },
      },
    },
    include: { lines: true },
  });
}

export async function createStock(
  fixture: Fixture,
  options: {
    itemId: string;
    quantity: number;
    batchStatus?: 'AVAILABLE' | 'QUARANTINE' | 'HOLD' | 'CONSUMED' | 'REJECTED';
    batchNumber?: string;
    binId?: string;
  },
) {
  const item = await prisma.item.findUniqueOrThrow({ where: { id: options.itemId } });
  const binId = options.binId ?? fixture.bin.id;
  const batch = await prisma.batch.create({
    data: {
      batchNumber: options.batchNumber ?? unique('LOT'),
      itemId: options.itemId,
      supplierId: fixture.supplier.id,
      status: options.batchStatus ?? 'AVAILABLE',
      receivedAt: new Date(),
    },
  });
  const balance = await prisma.inventoryBalance.create({
    data: {
      itemId: options.itemId,
      warehouseId: fixture.warehouse.id,
      binId,
      batchId: batch.id,
      onHandQuantity: new Prisma.Decimal(options.quantity),
      reservedQuantity: new Prisma.Decimal(0),
    },
  });
  await prisma.stockLedgerEntry.create({
    data: {
      itemId: options.itemId,
      warehouseId: fixture.warehouse.id,
      binId,
      batchId: batch.id,
      quantityDelta: new Prisma.Decimal(options.quantity),
      uom: item.baseUom,
      balanceAfter: new Prisma.Decimal(options.quantity),
      referenceType: 'GOODS_RECEIPT',
      referenceId: batch.id,
      reason: 'Fixture stock receipt',
      actorId: fixture.users.admin.id,
    },
  });
  return { batch, balance };
}

export async function createApprovedBom(
  fixture: Fixture,
  lines: Array<{ itemId: string; quantity: number; uom: string; scrapPercent?: number }>,
  output: { itemId?: string; outputQty?: number; version?: number } = {},
) {
  const itemId = output.itemId ?? fixture.finishedItem.id;
  const item = await prisma.item.findUniqueOrThrow({ where: { id: itemId } });
  return prisma.bom.create({
    data: {
      itemId,
      version: output.version ?? 1,
      status: 'APPROVED',
      outputQty: new Prisma.Decimal(output.outputQty ?? 1),
      outputUom: item.baseUom,
      effectiveFrom: new Date(Date.now() - 86_400_000),
      approvedById: fixture.users.admin.id,
      approvedAt: new Date(),
      lines: {
        create: lines.map((line) => ({
          componentItemId: line.itemId,
          quantity: new Prisma.Decimal(line.quantity),
          uom: line.uom,
          scrapPercent: new Prisma.Decimal(line.scrapPercent ?? 0),
        })),
      },
    },
    include: { lines: true },
  });
}
