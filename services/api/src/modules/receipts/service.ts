import { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import type { Request } from 'express';
import { prisma } from '../../db';
import { assertWarehouseAccess } from '../../lib/authz';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { documentNumber } from '../../lib/ids';
import { isSerializationFailure } from '../../lib/prismaErrors';

export interface ReceiptInput {
  purchaseOrderId: string;
  binId: string;
  idempotencyKey: string;
  notes?: string;
  lines: Array<{
    purchaseOrderLineId: string;
    quantity: number;
    acceptedQty: number;
    rejectedQty: number;
    lotNumber?: string;
    expiryAt?: string;
  }>;
}

export async function postGoodsReceipt(input: ReceiptInput, req: Request) {
  const receiptInclude = {
    lines: { include: { item: true, batch: true } },
    purchaseOrder: true,
  } satisfies Prisma.GoodsReceiptInclude;
  const MAX_ATTEMPTS = 3;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const existing = await prisma.goodsReceipt.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: receiptInclude,
    });
    if (existing) return { receipt: existing, replayed: true };

    try {
    const result = await prisma.$transaction(
      async (tx) => {
        const po = await tx.purchaseOrder.findUnique({
          where: { id: input.purchaseOrderId },
          include: { lines: { include: { item: true } }, supplier: true },
        });
        if (!po) throw notFound('Purchase order');
        if (!['APPROVED', 'PARTIALLY_RECEIVED'].includes(po.status)) {
          throw conflict(`Purchase order must be approved before receipt (current: ${po.status})`);
        }
        const warehouse = await tx.warehouse.findUnique({ where: { id: po.warehouseId } });
        if (!warehouse) throw notFound('Warehouse');
        assertWarehouseAccess(req.auth!, warehouse);
        const bin = await tx.bin.findUnique({ where: { id: input.binId } });
        if (!bin || bin.warehouseId !== warehouse.id) {
          throw badRequest('Receiving bin does not belong to the purchase order warehouse');
        }
        const poLines = new Map(po.lines.map((line) => [line.id, line]));
        const seen = new Set<string>();
        for (const line of input.lines) {
          if (seen.has(line.purchaseOrderLineId)) throw badRequest('Duplicate purchase order line in receipt');
          seen.add(line.purchaseOrderLineId);
          if (!poLines.has(line.purchaseOrderLineId)) {
            throw badRequest('Receipt line does not belong to this purchase order');
          }
        }

        const receiptNumber = documentNumber('GR');
        const receipt = await tx.goodsReceipt.create({
          data: {
            receiptNumber,
            purchaseOrderId: po.id,
            warehouseId: po.warehouseId,
            binId: bin.id,
            idempotencyKey: input.idempotencyKey,
            receivedById: req.auth!.userId,
            notes: input.notes,
          },
        });

        const createdLines: Array<{ id: string; batchId: string | null; itemId: string }> = [];

        for (const line of input.lines) {
          const poLine = poLines.get(line.purchaseOrderLineId)!;
          const accepted = new Decimal(line.acceptedQty);
          const rejected = new Decimal(line.rejectedQty);
          const delivered = new Decimal(line.quantity);
          if (accepted.lt(0) || rejected.lt(0)) throw badRequest('Accepted and rejected quantities cannot be negative');
          if (accepted.plus(rejected).gt(delivered)) {
            throw badRequest('Accepted plus rejected quantity cannot exceed delivered quantity');
          }
          if (delivered.lte(0)) throw badRequest('Receipt quantity must be greater than zero');
          if (new Decimal(poLine.receivedQty).plus(accepted).gt(poLine.quantity)) {
            throw conflict(`Receipt exceeds ordered quantity for item ${poLine.item.sku}`);
          }

          let batchId: string | null = null;
          let balanceId: string | null = null;
          if (accepted.gt(0)) {
            const batchNumber = line.lotNumber?.trim() || documentNumber('LOT');
            const duplicateLot = await tx.batch.findUnique({
              where: { itemId_batchNumber: { itemId: poLine.itemId, batchNumber } },
            });
            if (duplicateLot) {
              throw conflict(`Lot ${batchNumber} has already been received for ${poLine.item.sku}`);
            }
            const batch = await tx.batch.create({
              data: {
                batchNumber,
                itemId: poLine.itemId,
                supplierId: po.supplierId,
                status: poLine.item.requiresInspection ? 'QUARANTINE' : 'AVAILABLE',
                expiryAt: line.expiryAt ? new Date(line.expiryAt) : null,
                receivedAt: new Date(),
              },
            });
            batchId = batch.id;
            const balance = await tx.inventoryBalance.create({
              data: {
                itemId: poLine.itemId,
                warehouseId: po.warehouseId,
                binId: bin.id,
                batchId: batch.id,
                onHandQuantity: accepted,
                reservedQuantity: 0,
              },
            });
            balanceId = balance.id;
            await tx.stockLedgerEntry.create({
              data: {
                itemId: poLine.itemId,
                warehouseId: po.warehouseId,
                binId: bin.id,
                batchId: batch.id,
                quantityDelta: accepted,
                uom: poLine.item.baseUom,
                balanceAfter: accepted,
                referenceType: 'GOODS_RECEIPT',
                referenceId: receipt.id,
                reason: `Goods receipt ${receiptNumber}`,
                actorId: req.auth!.userId,
                requestId: req.requestId,
              },
            });
            if (poLine.item.requiresInspection) {
              await tx.qualityInspection.create({
                data: {
                  inspectionNumber: documentNumber('QC'),
                  type: 'INCOMING',
                  itemId: poLine.itemId,
                  batchId: batch.id,
                  status: 'PENDING',
                  sampledQty: accepted,
                  inspectorId: null,
                },
              });
            }
          }

          const createdLine = await tx.goodsReceiptLine.create({
            data: {
              goodsReceiptId: receipt.id,
              purchaseOrderLineId: poLine.id,
              itemId: poLine.itemId,
              quantity: delivered,
              acceptedQty: accepted,
              rejectedQty: rejected,
              uom: poLine.uom,
              lotNumber: line.lotNumber,
              batchId,
            },
          });
          await tx.purchaseOrderLine.update({
            where: { id: poLine.id },
            data: { receivedQty: { increment: accepted } },
          });
          createdLines.push({ id: createdLine.id, batchId, itemId: poLine.itemId });
          void balanceId;
        }

        const refreshed = await tx.purchaseOrder.findUniqueOrThrow({
          where: { id: po.id },
          include: { lines: true },
        });
        const fullyReceived = refreshed.lines.every((line) =>
          new Decimal(line.receivedQty).gte(line.quantity),
        );
        await tx.purchaseOrder.update({
          where: { id: po.id },
          data: { status: fullyReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED' },
        });

        return tx.goodsReceipt.findUniqueOrThrow({
          where: { id: receipt.id },
          include: {
            purchaseOrder: { include: { supplier: true } },
            warehouse: true,
            bin: true,
            lines: { include: { item: true, batch: true } },
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    return { receipt: result, replayed: false };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const replay = await prisma.goodsReceipt.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
          include: receiptInclude,
        });
        if (replay) return { receipt: replay, replayed: true };
      }
      if (isSerializationFailure(error)) {
        if (attempt < MAX_ATTEMPTS) {
          await wait(10 * attempt);
          continue;
        }
        throw conflict('Concurrent receipt posting detected; retry with the same idempotency key');
      }
      throw error;
    }
  }

  throw conflict('Concurrent receipt posting detected; retry with the same idempotency key');
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
