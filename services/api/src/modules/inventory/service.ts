import type { Prisma, PrismaClient } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { conflict, notFound } from '../../lib/errors';
import { documentNumber } from '../../lib/ids';

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

export interface BalanceRow {
  id: string;
  batchId: string;
  batchNumber: string;
  onHand: string;
  reserved: string;
  expiryAt: Date | null;
}

/**
 * Locks candidate balances with SELECT ... FOR UPDATE. Competing reservations
 * for the same item/warehouse are serialized until the transaction commits.
 */
export async function lockAvailableBalances(
  tx: Tx,
  itemId: string,
  warehouseId: string,
): Promise<BalanceRow[]> {
  return tx.$queryRaw<BalanceRow[]>`
    SELECT b.id,
           b."batchId",
           bt."batchNumber",
           b."onHandQuantity"::text AS "onHand",
           b."reservedQuantity"::text AS reserved,
           bt."expiryAt"
    FROM "InventoryBalance" b
    JOIN "Batch" bt ON bt.id = b."batchId"
    WHERE b."itemId" = ${itemId}::uuid
      AND b."warehouseId" = ${warehouseId}::uuid
      AND bt.status = 'AVAILABLE'
      AND (b."onHandQuantity" - b."reservedQuantity") > 0
      AND (bt."expiryAt" IS NULL OR bt."expiryAt" > now())
    ORDER BY bt."expiryAt" ASC NULLS LAST, bt."receivedAt" ASC
    FOR UPDATE OF b
  `;
}

export async function lockBalance(tx: Tx, balanceId: string) {
  const rows = await tx.$queryRaw<
    Array<{ id: string; onHand: string; reserved: string; itemId: string; batchId: string }>
  >`
    SELECT id, "onHandQuantity"::text AS "onHand", "reservedQuantity"::text AS reserved,
           "itemId", "batchId"
    FROM "InventoryBalance"
    WHERE id = ${balanceId}::uuid
    FOR UPDATE
  `;
  const balance = rows[0];
  if (!balance) throw notFound('Inventory balance');
  return {
    id: balance.id,
    onHand: new Decimal(balance.onHand),
    reserved: new Decimal(balance.reserved),
    itemId: balance.itemId,
    batchId: balance.batchId,
  };
}

export async function reserveWorkOrderMaterials(
  tx: Tx,
  params: {
    workOrderId: string;
    warehouseId: string;
    requirements: Array<{ itemId: string; itemSku: string; requiredQty: Decimal; uom: string }>;
    actorId: string;
    requestId: string;
  },
) {
  const created: Array<{ itemId: string; reservationId: string; quantity: Decimal }> = [];

  for (const requirement of params.requirements) {
    if (requirement.requiredQty.lte(0)) {
      throw conflict(`Invalid required quantity for ${requirement.itemSku}`);
    }
    const rows = await lockAvailableBalances(tx, requirement.itemId, params.warehouseId);
    let remaining = requirement.requiredQty;
    const selected: Array<{ balanceId: string; batchId: string; quantity: Decimal }> = [];

    for (const row of rows) {
      if (remaining.lte(0)) break;
      const available = new Decimal(row.onHand).minus(row.reserved);
      if (available.lte(0)) continue;
      const take = Decimal.min(remaining, available);
      selected.push({ balanceId: row.id, batchId: row.batchId, quantity: take });
      remaining = remaining.minus(take);
    }

    if (remaining.gt(0)) {
      throw conflict(
        `Insufficient stock for ${requirement.itemSku}: short by ${remaining.toString()} ${requirement.uom}`,
        {
          itemId: requirement.itemId,
          sku: requirement.itemSku,
          required: requirement.requiredQty.toString(),
          shortfall: remaining.toString(),
          uom: requirement.uom,
        },
      );
    }

    const reservation = await tx.materialReservation.create({
      data: {
        workOrderId: params.workOrderId,
        itemId: requirement.itemId,
        requiredQty: requirement.requiredQty,
        reservedQty: requirement.requiredQty,
        status: 'ACTIVE',
      },
    });

    for (const allocation of selected) {
      await tx.inventoryBalance.update({
        where: { id: allocation.balanceId },
        data: { reservedQuantity: { increment: allocation.quantity }, version: { increment: 1 } },
      });
      await tx.reservationAllocation.create({
        data: {
          reservationId: reservation.id,
          inventoryBalanceId: allocation.balanceId,
          batchId: allocation.batchId,
          quantity: allocation.quantity,
        },
      });
    }
    created.push({
      itemId: requirement.itemId,
      reservationId: reservation.id,
      quantity: requirement.requiredQty,
    });
  }

  return created;
}

export async function releaseWorkOrderReservations(tx: Tx, workOrderId: string): Promise<number> {
  const reservations = await tx.materialReservation.findMany({
    where: { workOrderId, status: 'ACTIVE' },
    include: { allocations: true },
  });
  for (const reservation of reservations) {
    for (const allocation of reservation.allocations) {
      await tx.inventoryBalance.update({
        where: { id: allocation.inventoryBalanceId },
        data: { reservedQuantity: { decrement: allocation.quantity }, version: { increment: 1 } },
      });
    }
    await tx.materialReservation.update({
      where: { id: reservation.id },
      data: { status: 'RELEASED', reservedQty: 0 },
    });
  }
  return reservations.length;
}

export async function consumeWorkOrderMaterials(
  tx: Tx,
  params: {
    workOrderId: string;
    actorId: string;
    requestId: string;
    warehouseId: string;
  },
) {
  const reservations = await tx.materialReservation.findMany({
    where: { workOrderId: params.workOrderId, status: 'ACTIVE' },
    include: {
      allocations: { include: { batch: true } },
      item: true,
    },
  });
  if (reservations.length === 0) throw conflict('No active material reservations to consume');

  for (const reservation of reservations) {
    if (reservation.allocations.length === 0) {
      throw conflict(`Reservation ${reservation.id} has no allocations`);
    }
    for (const allocation of reservation.allocations) {
      const balance = await lockBalance(tx, allocation.inventoryBalanceId);
      if (balance.reserved.lt(allocation.quantity)) {
        throw conflict('Reserved quantity no longer matches the inventory balance');
      }
      if (balance.onHand.lt(allocation.quantity)) {
        throw conflict('On-hand stock is lower than the reserved quantity');
      }
      const newOnHand = balance.onHand.minus(allocation.quantity);
      const newReserved = balance.reserved.minus(allocation.quantity);
      await tx.inventoryBalance.update({
        where: { id: balance.id },
        data: {
          onHandQuantity: newOnHand,
          reservedQuantity: newReserved,
          version: { increment: 1 },
        },
      });
      await tx.stockLedgerEntry.create({
        data: {
          itemId: reservation.itemId,
          warehouseId: params.warehouseId,
          binId: (
            await tx.inventoryBalance.findUniqueOrThrow({
              where: { id: allocation.inventoryBalanceId },
              select: { binId: true },
            })
          ).binId,
          batchId: allocation.batchId,
          quantityDelta: allocation.quantity.negated(),
          uom: reservation.item.baseUom,
          balanceAfter: newOnHand,
          referenceType: 'MATERIAL_CONSUMPTION',
          referenceId: params.workOrderId,
          reason: `Material consumed for work order`,
          actorId: params.actorId,
          requestId: params.requestId,
        },
      });
      await tx.materialConsumption.create({
        data: {
          workOrderId: params.workOrderId,
          reservationId: reservation.id,
          itemId: reservation.itemId,
          batchId: allocation.batchId,
          quantity: allocation.quantity,
          uom: reservation.item.baseUom,
          consumedById: params.actorId,
        },
      });
    }
    await tx.materialReservation.update({
      where: { id: reservation.id },
      data: { status: 'CONSUMED', reservedQty: 0 },
    });
  }
  return { reservationsConsumed: reservations.length };
}

export async function moveStock(
  tx: Tx,
  params: {
    balanceId: string;
    delta: Decimal;
    referenceType:
      | 'GOODS_RECEIPT'
      | 'MATERIAL_CONSUMPTION'
      | 'PRODUCTION_OUTPUT'
      | 'STOCK_ADJUSTMENT'
      | 'DISPATCH'
      | 'RESERVATION_RELEASE'
      | 'PRODUCTION_SCRAP';
    referenceId: string;
    reason?: string;
    actorId: string;
    requestId: string;
  },
) {
  const balance = await lockBalance(tx, params.balanceId);
  const newOnHand = balance.onHand.plus(params.delta);
  if (newOnHand.lt(0)) throw conflict('Stock adjustment would make on-hand quantity negative');
  if (newOnHand.lt(balance.reserved)) {
    throw conflict('Stock movement would make on-hand quantity lower than reserved quantity');
  }
  const inventory = await tx.inventoryBalance.update({
    where: { id: balance.id },
    data: { onHandQuantity: newOnHand, version: { increment: 1 } },
    include: { item: true },
  });
  const ledger = await tx.stockLedgerEntry.create({
    data: {
      itemId: inventory.itemId,
      warehouseId: inventory.warehouseId,
      binId: inventory.binId,
      batchId: inventory.batchId,
      quantityDelta: params.delta,
      uom: inventory.item.baseUom,
      balanceAfter: newOnHand,
      referenceType: params.referenceType,
      referenceId: params.referenceId,
      reason: params.reason,
      actorId: params.actorId,
      requestId: params.requestId,
    },
  });
  return { balance: inventory, ledger };
}

export async function adjustStock(
  tx: Tx,
  params: {
    adjustmentNumber: string;
    idempotencyKey: string;
    itemId: string;
    warehouseId: string;
    binId: string;
    batchId: string;
    quantityDelta: Decimal;
    reason: string;
    actorId: string;
    requestId: string;
  },
) {
  const balance = await tx.inventoryBalance.findUnique({
    where: {
      itemId_warehouseId_binId_batchId: {
        itemId: params.itemId,
        warehouseId: params.warehouseId,
        binId: params.binId,
        batchId: params.batchId,
      },
    },
  });
  if (!balance) throw notFound('Inventory balance for adjustment');
  const movement = await moveStock(tx, {
    balanceId: balance.id,
    delta: params.quantityDelta,
    referenceType: 'STOCK_ADJUSTMENT',
    referenceId: params.adjustmentNumber,
    reason: params.reason,
    actorId: params.actorId,
    requestId: params.requestId,
  });
  const adjustment = await tx.stockAdjustment.create({
    data: {
      adjustmentNumber: params.adjustmentNumber,
      idempotencyKey: params.idempotencyKey,
      itemId: params.itemId,
      warehouseId: params.warehouseId,
      binId: params.binId,
      batchId: params.batchId,
      quantityDelta: params.quantityDelta,
      reason: params.reason,
      actorId: params.actorId,
      ledgerEntryId: movement.ledger.id,
    },
  });
  return { adjustment, ledger: movement.ledger, balance: movement.balance };
}

export async function reconcileInventory(db: Db) {
  const mismatches = await db.$queryRaw<
    Array<{
      balanceId: string;
      itemId: string;
      warehouseId: string;
      batchId: string;
      balanceQty: string;
      ledgerQty: string;
      variance: string;
    }>
  >`
    SELECT b.id AS "balanceId",
           b."itemId",
           b."warehouseId",
           b."batchId",
           b."onHandQuantity"::text AS "balanceQty",
           COALESCE(SUM(l."quantityDelta"), 0)::text AS "ledgerQty",
           (b."onHandQuantity" - COALESCE(SUM(l."quantityDelta"), 0))::text AS variance
    FROM "InventoryBalance" b
    LEFT JOIN "StockLedgerEntry" l ON l."batchId" = b."batchId" AND l."warehouseId" = b."warehouseId"
    GROUP BY b.id
    HAVING b."onHandQuantity" <> COALESCE(SUM(l."quantityDelta"), 0)
  `;
  const negative = await db.$queryRaw<Array<{ id: string; itemId: string; onHand: string }>>`
    SELECT id, "itemId", "onHandQuantity"::text AS "onHand"
    FROM "InventoryBalance"
    WHERE "onHandQuantity" < 0 OR "reservedQuantity" < 0 OR "reservedQuantity" > "onHandQuantity"
  `;
  return {
    status: mismatches.length === 0 && negative.length === 0 ? 'HEALTHY' : 'ATTENTION_REQUIRED',
    mismatches,
    invalidBalances: negative,
    checkedAt: new Date().toISOString(),
  };
}

export async function getBatchTrace(db: Db, batchId: string) {
  const batch = await db.batch.findUnique({
    where: { id: batchId },
    include: {
      item: true,
      supplier: true,
      receiptLine: {
        include: {
          goodsReceipt: {
            include: { purchaseOrder: true, warehouse: true, bin: true },
          },
        },
      },
      productionBatch: {
        include: {
          workOrder: { include: { item: true } },
          warehouse: true,
          bin: true,
        },
      },
      inspections: { include: { results: true } },
      balances: { include: { warehouse: true, bin: true } },
      ledgerEntries: { orderBy: { createdAt: 'asc' } },
      dispatchLines: { include: { dispatch: true } },
      consumptions: {
        include: {
          workOrder: { include: { item: true } },
        },
      },
    },
  });
  if (!batch) throw notFound('Batch');

  // For an output batch, trace every component batch consumed by its work order.
  let componentBatches: unknown[] = [];
  if (batch.productionBatch) {
    const consumptions = await db.materialConsumption.findMany({
      where: { workOrderId: batch.productionBatch.workOrderId },
      include: { item: true, batch: true },
    });
    componentBatches = consumptions.map((consumption) => ({
      item: { id: consumption.item.id, sku: consumption.item.sku, name: consumption.item.name },
      batch: { id: consumption.batch.id, batchNumber: consumption.batch.batchNumber },
      quantity: consumption.quantity.toString(),
      uom: consumption.uom,
      consumedAt: consumption.consumedAt,
    }));
  }

  return {
    batch,
    trace: {
      source:
        batch.receiptLine?.goodsReceipt
          ? {
              type: 'SUPPLIER_RECEIPT',
              receiptNumber: batch.receiptLine.goodsReceipt.receiptNumber,
              purchaseOrder: batch.receiptLine.goodsReceipt.purchaseOrder.number,
              supplier: batch.supplier?.name,
              receivedAt: batch.receiptLine.goodsReceipt.receivedAt,
            }
          : batch.productionBatch
            ? {
                type: 'PRODUCTION',
                workOrder: batch.productionBatch.workOrder.number,
                producedAt: batch.productionBatch.producedAt,
              }
            : { type: 'MANUAL' },
      componentBatches,
      inspections: batch.inspections,
      movements: batch.ledgerEntries,
      balances: batch.balances,
      dispatched: batch.dispatchLines ?? [],
    },
  };
}
