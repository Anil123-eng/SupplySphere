import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

const ids = {
  plantPune: '11111111-1111-4111-8111-111111111111',
  plantChennai: '11111111-1111-4111-8111-111111111112',
  whRaw: '22222222-2222-4222-8222-222222222221',
  whFinished: '22222222-2222-4222-8222-222222222222',
  whQuality: '22222222-2222-4222-8222-222222222223',
  binRawA: '33333333-3333-4333-8333-333333333331',
  binRawB: '33333333-3333-4333-8333-333333333332',
  binFgA: '33333333-3333-4333-8333-333333333333',
  binQa: '33333333-3333-4333-8333-333333333334',
  supplierMetal: '44444444-4444-4444-8444-444444444441',
  supplierPack: '44444444-4444-4444-8444-444444444442',
  itemAluminium: '55555555-5555-4555-8555-555555555551',
  itemBolts: '55555555-5555-4555-8555-555555555552',
  itemCarton: '55555555-5555-4555-8555-555555555553',
  itemFrame: '55555555-5555-4555-8555-555555555554',
  bomFrame: '66666666-6666-4666-8666-666666666661',
  poMetal: '77777777-7777-4777-8777-777777777771',
  poPack: '77777777-7777-4777-8777-777777777772',
  woFrame: '88888888-8888-4888-8888-888888888881',
};

async function main() {
  console.log('Seeding SupplySphere demo data...');
  const password = await bcrypt.hash('SupplySphere!2026', 12);

  await prisma.plant.upsert({
    where: { id: ids.plantPune },
    create: { id: ids.plantPune, code: 'PUNE', name: 'Pune Manufacturing Plant', timezone: 'Asia/Kolkata' },
    update: { name: 'Pune Manufacturing Plant' },
  });
  await prisma.plant.upsert({
    where: { id: ids.plantChennai },
    create: { id: ids.plantChennai, code: 'CHENNAI', name: 'Chennai Assembly Plant', timezone: 'Asia/Kolkata' },
    update: { name: 'Chennai Assembly Plant' },
  });

  for (const warehouse of [
    { id: ids.whRaw, code: 'WH-RAW', name: 'Raw Material Store', type: 'RAW' },
    { id: ids.whFinished, code: 'WH-FG', name: 'Finished Goods Store', type: 'FINISHED' },
    { id: ids.whQuality, code: 'WH-QA', name: 'Quality Hold Area', type: 'QUARANTINE' },
  ]) {
    await prisma.warehouse.upsert({
      where: { id: warehouse.id },
      create: { ...warehouse, plantId: ids.plantPune },
      update: { name: warehouse.name, type: warehouse.type },
    });
  }

  for (const bin of [
    { id: ids.binRawA, warehouseId: ids.whRaw, code: 'A-01', zone: 'A' },
    { id: ids.binRawB, warehouseId: ids.whRaw, code: 'B-01', zone: 'B' },
    { id: ids.binFgA, warehouseId: ids.whFinished, code: 'FG-01', zone: 'FG' },
    { id: ids.binQa, warehouseId: ids.whQuality, code: 'QA-01', zone: 'QA' },
  ]) {
    await prisma.bin.upsert({
      where: { id: bin.id },
      create: bin,
      update: { zone: bin.zone },
    });
  }

  const warehouseAccess = [
    { warehouseId: ids.whRaw, binId: ids.binRawA },
    { warehouseId: ids.whFinished, binId: ids.binFgA },
    { warehouseId: ids.whQuality, binId: ids.binQa },
  ];

  for (const supplier of [
    {
      id: ids.supplierMetal,
      code: 'NORTHSTAR',
      name: 'Northstar Metals',
      contactEmail: 'sales@northstar.example',
      contactPhone: '+91-20-5550-1000',
      leadTimeDays: 7,
      performanceScore: new Decimal(92.5),
      onTimeDeliveryRate: new Decimal(94),
      qualityAcceptanceRate: new Decimal(97.5),
      externalId: 'SUP-NORTHSTAR',
    },
    {
      id: ids.supplierPack,
      code: 'PACKWELL',
      name: 'Packwell Industries',
      contactEmail: 'orders@packwell.example',
      contactPhone: '+91-44-5550-2000',
      leadTimeDays: 5,
      performanceScore: new Decimal(88),
      onTimeDeliveryRate: new Decimal(90),
      qualityAcceptanceRate: new Decimal(95),
      externalId: 'SUP-PACKWELL',
    },
  ]) {
    await prisma.supplier.upsert({
      where: { id: supplier.id },
      create: supplier,
      update: { name: supplier.name, leadTimeDays: supplier.leadTimeDays },
    });
  }

  const users = [
    {
      id: '99999999-9999-4999-8999-999999999901',
      email: 'admin@supplysphere.local',
      name: 'Aarav Admin',
      role: 'SUPER_ADMIN' as const,
      plantId: ids.plantPune,
      department: 'Operations',
    },
    {
      id: '99999999-9999-4999-8999-999999999902',
      email: 'procurement@supplysphere.local',
      name: 'Priya Procurement',
      role: 'PROCUREMENT_OFFICER' as const,
      plantId: ids.plantPune,
      department: 'Procurement',
    },
    {
      id: '99999999-9999-4999-8999-999999999903',
      email: 'supplier@northstar.example',
      name: 'Northstar Portal',
      role: 'SUPPLIER' as const,
      supplierId: ids.supplierMetal,
      department: 'Supplier Portal',
    },
    {
      id: '99999999-9999-4999-8999-999999999904',
      email: 'warehouse@supplysphere.local',
      name: 'Waseem Warehouse',
      role: 'WAREHOUSE_OPERATOR' as const,
      plantId: ids.plantPune,
      department: 'Warehouse',
    },
    {
      id: '99999999-9999-4999-8999-999999999905',
      email: 'planner@supplysphere.local',
      name: 'Pooja Planner',
      role: 'PRODUCTION_PLANNER' as const,
      plantId: ids.plantPune,
      department: 'Production Planning',
    },
    {
      id: '99999999-9999-4999-8999-999999999906',
      email: 'quality@supplysphere.local',
      name: 'Qadir Quality',
      role: 'QUALITY_INSPECTOR' as const,
      plantId: ids.plantPune,
      department: 'Quality',
    },
    {
      id: '99999999-9999-4999-8999-999999999907',
      email: 'finance@supplysphere.local',
      name: 'Farah Finance',
      role: 'FINANCE_OFFICER' as const,
      plantId: ids.plantPune,
      department: 'Finance',
    },
  ];

  for (const user of users) {
    await prisma.user.upsert({
      where: { id: user.id },
      create: {
        ...user,
        passwordHash: password,
        email: user.email.toLowerCase(),
      },
      update: {
        email: user.email.toLowerCase(),
        name: user.name,
        plantId: user.plantId,
        supplierId: user.supplierId,
        department: user.department,
      },
    });
    if (user.role !== 'SUPPLIER') {
      for (const access of warehouseAccess) {
        await prisma.userWarehouseAccess.upsert({
          where: { userId_warehouseId: { userId: user.id, warehouseId: access.warehouseId } },
          create: { userId: user.id, warehouseId: access.warehouseId },
          update: {},
        });
      }
    }
  }

  for (const item of [
    {
      id: ids.itemAluminium,
      sku: 'RAW-ALUM-6061',
      name: 'Aluminium Billet 6061',
      description: 'Extruded aluminium billet for frame production',
      type: 'RAW_MATERIAL' as const,
      baseUom: 'KG',
      standardCost: new Decimal('4.20'),
      reorderPoint: new Decimal(500),
      safetyStock: new Decimal(200),
      leadTimeDays: 7,
      requiresInspection: true,
    },
    {
      id: ids.itemBolts,
      sku: 'COMP-BOLT-M8',
      name: 'M8 Hex Bolt',
      description: 'Zinc plated M8 bolt',
      type: 'COMPONENT' as const,
      baseUom: 'PCS',
      standardCost: new Decimal('0.15'),
      reorderPoint: new Decimal(4000),
      safetyStock: new Decimal(1000),
      leadTimeDays: 10,
      requiresInspection: false,
    },
    {
      id: ids.itemCarton,
      sku: 'PKG-CARTON-FRAME',
      name: 'Frame Shipping Carton',
      type: 'PACKAGING' as const,
      baseUom: 'PCS',
      standardCost: new Decimal('0.80'),
      reorderPoint: new Decimal(400),
      safetyStock: new Decimal(100),
      leadTimeDays: 5,
      requiresInspection: false,
    },
    {
      id: ids.itemFrame,
      sku: 'FIN-FRAME-700C',
      name: '700C Bicycle Frame',
      description: 'Aluminium bicycle frame',
      type: 'FINISHED_GOOD' as const,
      baseUom: 'PCS',
      standardCost: new Decimal('32.50'),
      reorderPoint: new Decimal(50),
      safetyStock: new Decimal(20),
      leadTimeDays: 3,
      requiresInspection: true,
    },
  ]) {
    await prisma.item.upsert({
      where: { id: item.id },
      create: item,
      update: { name: item.name, standardCost: item.standardCost, isActive: true },
    });
  }

  await prisma.bom.upsert({
    where: { itemId_version: { itemId: ids.itemFrame, version: 1 } },
    create: {
      id: ids.bomFrame,
      itemId: ids.itemFrame,
      version: 1,
      status: 'APPROVED',
      outputQty: new Decimal(1),
      outputUom: 'PCS',
      effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
      approvedAt: new Date(),
      approvedById: users[0].id,
      lines: {
        create: [
          {
            componentItemId: ids.itemAluminium,
            quantity: new Decimal('4.000'),
            uom: 'KG',
            scrapPercent: new Decimal(2),
          },
          {
            componentItemId: ids.itemBolts,
            quantity: new Decimal(8),
            uom: 'PCS',
            scrapPercent: new Decimal(1),
          },
          {
            componentItemId: ids.itemCarton,
            quantity: new Decimal(1),
            uom: 'PCS',
            scrapPercent: new Decimal(0),
          },
        ],
      },
    },
    update: {
      status: 'APPROVED',
      approvedAt: new Date(),
      approvedById: users[0].id,
    },
  });

  for (const limit of [
    { role: 'PROCUREMENT_OFFICER' as const, maxAmount: new Decimal(25_000) },
    { role: 'FINANCE_OFFICER' as const, maxAmount: new Decimal(1_000_000) },
    { role: 'PRODUCTION_PLANNER' as const, maxAmount: new Decimal(5_000) },
  ]) {
    const existing = await prisma.approvalLimit.findFirst({
      where: { role: limit.role, plantId: null },
    });
    if (existing) {
      await prisma.approvalLimit.update({
        where: { id: existing.id },
        data: { maxAmount: limit.maxAmount, currency: 'USD' },
      });
    } else {
      await prisma.approvalLimit.create({
        data: { role: limit.role, maxAmount: limit.maxAmount, currency: 'USD' },
      });
    }
  }

  await seedPurchaseOrder({
    id: ids.poMetal,
    number: 'PO-SEED-1001',
    supplierId: ids.supplierMetal,
    itemId: ids.itemAluminium,
    quantity: 1000,
    received: 800,
    unitCost: 4.2,
    expectedDate: new Date('2026-11-20T00:00:00.000Z'),
    lotNumber: 'AL-2026-001',
    binId: ids.binRawA,
    batchId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    batchStatus: 'AVAILABLE',
  });
  await seedPurchaseOrder({
    id: ids.poPack,
    number: 'PO-SEED-1002',
    supplierId: ids.supplierPack,
    itemId: ids.itemCarton,
    quantity: 500,
    received: 300,
    unitCost: 0.8,
    expectedDate: new Date('2026-11-25T00:00:00.000Z'),
    lotNumber: 'CTN-2026-001',
    binId: ids.binRawB,
    batchId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
    batchStatus: 'AVAILABLE',
  });

  // Bolts are purchased on a second line of the metal PO for a simpler demo.
  const boltUser = await prisma.user.findUniqueOrThrow({ where: { id: users[3].id } });
  const boltBatchId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
  const existingBolt = await prisma.batch.findUnique({
    where: { itemId_batchNumber: { itemId: ids.itemBolts, batchNumber: 'BOLT-2026-001' } },
  });
  if (!existingBolt) {
    const batch = await prisma.batch.create({
      data: {
        id: boltBatchId,
        batchNumber: 'BOLT-2026-001',
        itemId: ids.itemBolts,
        supplierId: ids.supplierMetal,
        status: 'AVAILABLE',
        receivedAt: new Date('2026-11-18T00:00:00.000Z'),
      },
    });
    const balance = await prisma.inventoryBalance.create({
      data: {
        itemId: ids.itemBolts,
        warehouseId: ids.whRaw,
        binId: ids.binRawB,
        batchId: batch.id,
        onHandQuantity: new Decimal(2000),
        reservedQuantity: 0,
      },
    });
    await prisma.stockLedgerEntry.create({
      data: {
        itemId: ids.itemBolts,
        warehouseId: ids.whRaw,
        binId: ids.binRawB,
        batchId: batch.id,
        quantityDelta: new Decimal(2000),
        uom: 'PCS',
        balanceAfter: new Decimal(2000),
        referenceType: 'STOCK_ADJUSTMENT',
        referenceId: balance.id,
        reason: 'Opening seed balance for M8 bolts',
        actorId: boltUser.id,
        requestId: 'seed',
      },
    });
  }

  const existingWo = await prisma.workOrder.findUnique({ where: { id: ids.woFrame } });
  if (!existingWo) {
    await prisma.workOrder.create({
      data: {
        id: ids.woFrame,
        number: 'WO-SEED-2001',
        itemId: ids.itemFrame,
        bomVersionId: ids.bomFrame,
        plantId: ids.plantPune,
        warehouseId: ids.whRaw,
        outputBinId: ids.binFgA,
        status: 'DRAFT',
        quantityPlanned: new Decimal(100),
        priority: 2,
        dueDate: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
        plannedStart: new Date(Date.now() + 24 * 60 * 60 * 1000),
        plannedEnd: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
        createdById: users[4].id,
        notes: 'Seed demonstration work order for 100 frames',
      },
    });
  }

  console.log('Seed complete. Demo login: admin@supplysphere.local / SupplySphere!2026');
}

async function seedPurchaseOrder(input: {
  id: string;
  number: string;
  supplierId: string;
  itemId: string;
  quantity: number;
  received: number;
  unitCost: number;
  expectedDate: Date;
  lotNumber: string;
  binId: string;
  batchId: string;
  batchStatus: 'AVAILABLE' | 'QUARANTINE';
}) {
  const existing = await prisma.purchaseOrder.findUnique({ where: { id: input.id } });
  if (existing) return;
  const item = await prisma.item.findUniqueOrThrow({ where: { id: input.itemId } });
  const user = await prisma.user.findFirstOrThrow({ where: { role: 'WAREHOUSE_OPERATOR' } });
  const subtotal = new Decimal(input.quantity).mul(input.unitCost).toDecimalPlaces(2);
  const po = await prisma.purchaseOrder.create({
    data: {
      id: input.id,
      number: input.number,
      supplierId: input.supplierId,
      plantId: ids.plantPune,
      warehouseId: ids.whRaw,
      status: input.received >= input.quantity ? 'RECEIVED' : 'PARTIALLY_RECEIVED',
      subtotal,
      expectedDate: input.expectedDate,
      approvedAt: new Date('2026-11-01T00:00:00.000Z'),
      approvedById: user.id,
      requestedById: user.id,
      lines: {
        create: {
          itemId: input.itemId,
          quantity: new Decimal(input.quantity),
          receivedQty: new Decimal(input.received),
          uom: item.baseUom,
          unitCost: new Decimal(input.unitCost),
          lineTotal: subtotal,
        },
      },
    },
    include: { lines: true },
  });
  const received = new Decimal(input.received);
  const batch = await prisma.batch.create({
    data: {
      id: input.batchId,
      batchNumber: input.lotNumber,
      itemId: input.itemId,
      supplierId: input.supplierId,
      status: input.batchStatus,
      receivedAt: new Date('2026-11-18T00:00:00.000Z'),
    },
  });
  const balance = await prisma.inventoryBalance.create({
    data: {
      itemId: input.itemId,
      warehouseId: ids.whRaw,
      binId: input.binId,
      batchId: batch.id,
      onHandQuantity: received,
      reservedQuantity: 0,
    },
  });
  const receipt = await prisma.goodsReceipt.create({
    data: {
      receiptNumber: `GR-${input.number}`,
      purchaseOrderId: po.id,
      warehouseId: ids.whRaw,
      binId: input.binId,
      idempotencyKey: `seed-receipt-${input.number}`,
      receivedById: user.id,
      receivedAt: new Date('2026-11-18T00:00:00.000Z'),
      lines: {
        create: {
          purchaseOrderLineId: po.lines[0]!.id,
          itemId: input.itemId,
          quantity: received,
          acceptedQty: received,
          rejectedQty: new Decimal(0),
          uom: item.baseUom,
          lotNumber: input.lotNumber,
          batchId: batch.id,
        },
      },
    },
  });
  await prisma.stockLedgerEntry.create({
    data: {
      itemId: input.itemId,
      warehouseId: ids.whRaw,
      binId: input.binId,
      batchId: batch.id,
      quantityDelta: received,
      uom: item.baseUom,
      balanceAfter: received,
      referenceType: 'GOODS_RECEIPT',
      referenceId: receipt.id,
      reason: `Seed receipt ${receipt.receiptNumber}`,
      actorId: user.id,
      requestId: 'seed',
    },
  });
  if (input.batchStatus === 'QUARANTINE') {
    await prisma.qualityInspection.create({
      data: {
        inspectionNumber: `QC-${input.number}`,
        type: 'INCOMING',
        itemId: input.itemId,
        batchId: batch.id,
        status: 'PENDING',
        sampledQty: received,
      },
    });
  }
  void balance;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
