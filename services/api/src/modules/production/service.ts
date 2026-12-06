import { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import type { Request } from 'express';
import { prisma } from '../../db';
import { calculateBomRequirement } from '../../domain/units';
import { assertPlantAccess, assertWarehouseAccess } from '../../lib/authz';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { documentNumber } from '../../lib/ids';
import {
  consumeWorkOrderMaterials,
  releaseWorkOrderReservations,
  reserveWorkOrderMaterials,
} from '../inventory/service';

type Db = Prisma.TransactionClient;

export interface BomRequirement {
  itemId: string;
  itemSku: string;
  itemName: string;
  uom: string;
  requiredQty: Decimal;
}

export function calculateRequirements(
  workOrderQty: Decimal.Value,
  bom: {
    id: string;
    outputQty: Decimal.Value;
    lines: Array<{
      componentItemId: string;
      quantity: Decimal.Value;
      uom: string;
      scrapPercent: Decimal.Value;
      component: { sku: string; name: string; baseUom: string; isActive: boolean };
    }>;
  },
): BomRequirement[] {
  if (bom.lines.length === 0) throw conflict('BOM has no components');
  return bom.lines.map((line) => {
    if (!line.component.isActive) throw conflict(`Component ${line.component.sku} is inactive`);
    if (line.uom !== line.component.baseUom) {
      throw conflict(`BOM UoM ${line.uom} does not match base UoM ${line.component.baseUom} for ${line.component.sku}`);
    }
    return {
      itemId: line.componentItemId,
      itemSku: line.component.sku,
      itemName: line.component.name,
      uom: line.uom,
      requiredQty: calculateBomRequirement(
        line.quantity,
        bom.outputQty,
        workOrderQty,
        line.scrapPercent,
      ),
    };
  });
}

async function lockWorkOrder(tx: Db, id: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "WorkOrder" WHERE id = ${id}::uuid FOR UPDATE
  `;
  if (!rows[0]) throw notFound('Work order');
  return tx.workOrder.findUniqueOrThrow({
    where: { id },
    include: {
      item: true,
      bom: { include: { lines: { include: { component: true } } } },
      warehouse: true,
      plant: true,
    },
  });
}

export async function releaseWorkOrder(id: string, req: Request) {
  return prisma.$transaction(
    async (tx) => {
      const workOrder = await lockWorkOrder(tx, id);
      assertPlantAccess(req.auth!, workOrder.plantId);
      assertWarehouseAccess(req.auth!, workOrder.warehouse);
      if (workOrder.status !== 'DRAFT') {
        throw conflict(`Only draft work orders can be released (current: ${workOrder.status})`);
      }
      if (workOrder.bom.status !== 'APPROVED') throw conflict('BOM must be approved before release');
      if (workOrder.bom.itemId !== workOrder.itemId) throw conflict('BOM does not produce this item');
      if (workOrder.bom.effectiveFrom && workOrder.bom.effectiveFrom > new Date()) {
        throw conflict('BOM is not yet effective');
      }
      if (new Decimal(workOrder.quantityPlanned).lte(0)) throw conflict('Work order quantity must be positive');
      const requirements = calculateRequirements(workOrder.quantityPlanned, workOrder.bom);

      await reserveWorkOrderMaterials(tx, {
        workOrderId: workOrder.id,
        warehouseId: workOrder.warehouseId,
        requirements,
        actorId: req.auth!.userId,
        requestId: req.requestId,
      });

      const updated = await tx.workOrder.update({
        where: { id: workOrder.id },
        data: { status: 'RELEASED', releasedAt: new Date() },
        include: {
          item: true,
          bom: true,
          reservations: {
            include: { item: true, allocations: { include: { batch: true } } },
          },
        },
      });
      return { workOrder: updated, requirements };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15_000 },
  );
}

export async function consumeWorkOrder(id: string, req: Request) {
  return prisma.$transaction(
    async (tx) => {
      const workOrder = await lockWorkOrder(tx, id);
      assertPlantAccess(req.auth!, workOrder.plantId);
      assertWarehouseAccess(req.auth!, workOrder.warehouse);
      if (!['RELEASED', 'IN_PROGRESS'].includes(workOrder.status)) {
        throw conflict(`Materials can only be consumed from a released order (current: ${workOrder.status})`);
      }
      const result = await consumeWorkOrderMaterials(tx, {
        workOrderId: workOrder.id,
        actorId: req.auth!.userId,
        requestId: req.requestId,
        warehouseId: workOrder.warehouseId,
      });
      const updated = await tx.workOrder.update({
        where: { id: workOrder.id },
        data: { status: 'IN_PROGRESS' },
        include: {
          item: true,
          consumptions: { include: { item: true, batch: true } },
          reservations: true,
        },
      });
      return { workOrder: updated, ...result };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15_000 },
  );
}

export async function completeWorkOrder(
  id: string,
  input: { quantityProduced: number; quantityRejected: number; notes?: string },
  req: Request,
) {
  return prisma.$transaction(
    async (tx) => {
      const workOrder = await lockWorkOrder(tx, id);
      assertPlantAccess(req.auth!, workOrder.plantId);
      assertWarehouseAccess(req.auth!, workOrder.warehouse);
      if (workOrder.status !== 'IN_PROGRESS') {
        throw conflict(`Only in-progress work orders can be completed (current: ${workOrder.status})`);
      }
      const activeReservations = await tx.materialReservation.count({
        where: { workOrderId: id, status: 'ACTIVE' },
      });
      if (activeReservations > 0) throw conflict('All reserved materials must be consumed before completion');

      const produced = new Decimal(input.quantityProduced);
      const rejected = new Decimal(input.quantityRejected);
      if (produced.lte(0)) throw badRequest('Produced quantity must be greater than zero');
      if (rejected.lt(0) || rejected.gt(produced)) throw badRequest('Rejected quantity is invalid');
      if (produced.gt(workOrder.quantityPlanned)) {
        throw badRequest('Produced quantity cannot exceed the planned quantity');
      }

      const bin = workOrder.outputBinId
        ? await tx.bin.findUnique({ where: { id: workOrder.outputBinId } })
        : await tx.bin.findFirst({ where: { warehouseId: workOrder.warehouseId, isActive: true }, orderBy: { code: 'asc' } });
      if (!bin || bin.warehouseId !== workOrder.warehouseId) {
        throw conflict('No valid output bin is configured for the work order warehouse');
      }

      const batchNumber = documentNumber('FG');
      const batch = await tx.batch.create({
        data: {
          batchNumber,
          itemId: workOrder.itemId,
          status: 'QUARANTINE',
          manufacturedAt: new Date(),
          receivedAt: new Date(),
        },
      });
      const balance = await tx.inventoryBalance.create({
        data: {
          itemId: workOrder.itemId,
          warehouseId: workOrder.warehouseId,
          binId: bin.id,
          batchId: batch.id,
          onHandQuantity: produced.minus(rejected),
          reservedQuantity: 0,
        },
      });
      if (produced.minus(rejected).gt(0)) {
        await tx.stockLedgerEntry.create({
          data: {
            itemId: workOrder.itemId,
            warehouseId: workOrder.warehouseId,
            binId: bin.id,
            batchId: batch.id,
            quantityDelta: produced.minus(rejected),
            uom: workOrder.item.baseUom,
            balanceAfter: produced.minus(rejected),
            referenceType: 'PRODUCTION_OUTPUT',
            referenceId: workOrder.id,
            reason: `Production output for ${workOrder.number}`,
            actorId: req.auth!.userId,
            requestId: req.requestId,
          },
        });
      }
      if (rejected.gt(0)) {
        await tx.stockLedgerEntry.create({
          data: {
            itemId: workOrder.itemId,
            warehouseId: workOrder.warehouseId,
            binId: bin.id,
            batchId: batch.id,
            quantityDelta: new Decimal(0),
            uom: workOrder.item.baseUom,
            balanceAfter: produced.minus(rejected),
            referenceType: 'PRODUCTION_SCRAP',
            referenceId: workOrder.id,
            reason: `Rejected quantity ${rejected.toString()} recorded for ${workOrder.number}`,
            actorId: req.auth!.userId,
            requestId: req.requestId,
          },
        });
      }
      const productionBatch = await tx.productionBatch.create({
        data: {
          workOrderId: workOrder.id,
          batchId: batch.id,
          itemId: workOrder.itemId,
          warehouseId: workOrder.warehouseId,
          binId: bin.id,
          batchNumber,
          quantityProduced: produced,
          quantityRejected: rejected,
          status: 'QUARANTINE',
        },
      });
      const inspection = await tx.qualityInspection.create({
        data: {
          inspectionNumber: documentNumber('QC'),
          type: 'FINAL',
          itemId: workOrder.itemId,
          batchId: batch.id,
          workOrderId: workOrder.id,
          productionBatchId: productionBatch.id,
          status: 'PENDING',
          sampledQty: produced.minus(rejected),
        },
      });
      const updated = await tx.workOrder.update({
        where: { id: workOrder.id },
        data: {
          status: 'QUALITY_HOLD',
          quantityProduced: produced,
          quantityRejected: rejected,
          completedAt: new Date(),
          notes: input.notes ?? workOrder.notes,
        },
        include: {
          item: true,
          productionBatches: { include: { batch: true, inspections: true } },
        },
      });
      return { workOrder: updated, productionBatch, inspection, balance };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15_000 },
  );
}

export async function cancelWorkOrder(id: string, req: Request) {
  return prisma.$transaction(async (tx) => {
    const workOrder = await lockWorkOrder(tx, id);
    assertPlantAccess(req.auth!, workOrder.plantId);
    assertWarehouseAccess(req.auth!, workOrder.warehouse);
    if (!['DRAFT', 'RESERVED', 'RELEASED'].includes(workOrder.status)) {
      throw conflict(`Work order cannot be cancelled from status ${workOrder.status}`);
    }
    await releaseWorkOrderReservations(tx, id);
    return tx.workOrder.update({
      where: { id },
      data: { status: 'CANCELLED' },
      include: { item: true, reservations: true },
    });
  });
}
