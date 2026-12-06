import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import {
  app,
  bearer,
  createApprovedBom,
  createApprovedPurchaseOrder,
  createFixture,
  truncateAll,
  type Fixture,
} from './helpers/fixture';

async function createWorkOrder(fixture: Fixture, bomId: string, quantity: number) {
  const response = await request(app)
    .post('/api/v1/work-orders')
    .set('authorization', bearer(fixture.users.planner.id))
    .send({
      itemId: fixture.finishedItem.id,
      bomVersionId: bomId,
      plantId: fixture.plant.id,
      warehouseId: fixture.warehouse.id,
      outputBinId: fixture.fgBin.id,
      quantityPlanned: quantity,
      priority: 1,
    });
  expect(response.status).toBe(201);
  return response.body.data as { id: string; number: string };
}

beforeEach(async () => {
  await truncateAll();
});

describe('batch traceability chain', () => {
  it('traces supplier lot -> inspection -> consumption -> finished goods -> dispatch', async () => {
    const fixture = await createFixture();

    // 1. Approved BOM: two kilos of billet per frame.
    const bom = await createApprovedBom(fixture, [
      { itemId: fixture.rawItem.id, quantity: 2, uom: 'KG' },
    ]);

    // 2. Supplier receipt creates a quarantined batch plus an incoming inspection.
    const po = await createApprovedPurchaseOrder(fixture, {
      itemId: fixture.rawItem.id,
      quantity: 20,
      uom: 'KG',
    });
    const receiptResponse = await request(app)
      .post('/api/v1/goods-receipts')
      .set('authorization', bearer(fixture.users.operator.id))
      .send({
        purchaseOrderId: po.id,
        binId: fixture.bin.id,
        idempotencyKey: `trace-receipt-${Date.now()}`,
        lines: [
          {
            purchaseOrderLineId: po.lines[0]!.id,
            quantity: 20,
            acceptedQty: 20,
            rejectedQty: 0,
            lotNumber: 'TRACE-DECCAN-001',
          },
        ],
      });
    expect(receiptResponse.status).toBe(201);
    const receipt = receiptResponse.body.data as {
      receiptNumber: string;
      lines: Array<{ batch: { id: string; batchNumber: string; status: string } }>;
    };
    const rawBatchId = receipt.lines[0]!.batch.id;

    const rawBatchAfterReceipt = await prisma.batch.findUniqueOrThrow({ where: { id: rawBatchId } });
    expect(rawBatchAfterReceipt.status).toBe('QUARANTINE');
    expect(rawBatchAfterReceipt.supplierId).toBe(fixture.supplier.id);

    const incoming = await prisma.qualityInspection.findFirstOrThrow({
      where: { batchId: rawBatchId, type: 'INCOMING' },
    });
    const incomingResult = await request(app)
      .post(`/api/v1/quality/${incoming.id}/complete`)
      .set('authorization', bearer(fixture.users.inspector.id))
      .send({
        status: 'PASSED',
        rejectedQty: 0,
        notes: 'Chemical composition within specification',
        results: [
          {
            parameter: 'Tensile strength',
            expectedValue: '>= 310 MPa',
            actualValue: '325 MPa',
            passed: true,
          },
        ],
      });
    expect(incomingResult.status).toBe(200);
    expect(incomingResult.body.data.batchStatus).toBe('AVAILABLE');

    const releasedRaw = await prisma.batch.findUniqueOrThrow({ where: { id: rawBatchId } });
    expect(releasedRaw.status).toBe('AVAILABLE');

    // 3. Work order reserves, consumes and completes with a rejected unit.
    const workOrder = await createWorkOrder(fixture, bom.id, 5);

    const release = await request(app)
      .post(`/api/v1/work-orders/${workOrder.id}/release`)
      .set('authorization', bearer(fixture.users.planner.id));
    expect(release.status).toBe(200);

    const consume = await request(app)
      .post(`/api/v1/work-orders/${workOrder.id}/consume`)
      .set('authorization', bearer(fixture.users.planner.id));
    expect(consume.status).toBe(200);
    expect(consume.body.data.workOrder.status).toBe('IN_PROGRESS');

    const complete = await request(app)
      .post(`/api/v1/work-orders/${workOrder.id}/complete`)
      .set('authorization', bearer(fixture.users.planner.id))
      .send({ quantityProduced: 5, quantityRejected: 1, notes: 'One frame failed torque check' });
    expect(complete.status).toBe(200);
    const finalInspectionId = complete.body.data.inspection.id as string;
    const fgBatchId = complete.body.data.productionBatch.batchId as string;
    const fgBatchNumber = complete.body.data.productionBatch.batchNumber as string;

    const rawBalance = await prisma.inventoryBalance.findFirstOrThrow({
      where: { batchId: rawBatchId },
    });
    expect(Number(rawBalance.onHandQuantity)).toBe(10);
    expect(Number(rawBalance.reservedQuantity)).toBe(0);

    const consumedLedger = await prisma.stockLedgerEntry.findMany({
      where: { batchId: rawBatchId, referenceType: 'MATERIAL_CONSUMPTION' },
    });
    expect(consumedLedger).toHaveLength(1);
    expect(Number(consumedLedger[0]!.quantityDelta)).toBe(-10);
    expect(Number(consumedLedger[0]!.balanceAfter)).toBe(10);

    // 4. Final inspection releases the finished-goods batch.
    const finalResult = await request(app)
      .post(`/api/v1/quality/${finalInspectionId}/complete`)
      .set('authorization', bearer(fixture.users.inspector.id))
      .send({
        status: 'PASSED',
        rejectedQty: 0,
        results: [
          { parameter: 'Frame alignment', expectedValue: '< 1 mm', actualValue: '0.4 mm', passed: true },
        ],
      });
    expect(finalResult.status).toBe(200);
    expect(finalResult.body.data.workOrderStatus).toBe('DISPATCH_READY');

    const orderAfterQuality = await prisma.workOrder.findUniqueOrThrow({
      where: { id: workOrder.id },
    });
    expect(orderAfterQuality.status).toBe('DISPATCH_READY');

    // 5. Trace the raw batch back to the supplier receipt and forward to consumption.
    const rawTraceResponse = await request(app)
      .get(`/api/v1/inventory/batches/${rawBatchId}/trace`)
      .set('authorization', bearer(fixture.users.admin.id));
    expect(rawTraceResponse.status).toBe(200);
    const rawTrace = rawTraceResponse.body.data;

    expect(rawTrace.trace.source).toMatchObject({
      type: 'SUPPLIER_RECEIPT',
      receiptNumber: receipt.receiptNumber,
      purchaseOrder: po.number,
      supplier: fixture.supplier.name,
    });
    expect(
      rawTrace.trace.movements.map((movement: { referenceType: string }) => movement.referenceType),
    ).toEqual(expect.arrayContaining(['GOODS_RECEIPT', 'MATERIAL_CONSUMPTION']));
    expect(
      rawTrace.trace.inspections.map((inspection: { type: string; status: string }) => ({
        type: inspection.type,
        status: inspection.status,
      })),
    ).toEqual(expect.arrayContaining([{ type: 'INCOMING', status: 'PASSED' }]));

    // 6. Trace the finished-goods batch back to the consumed component batch.
    const fgTraceResponse = await request(app)
      .get(`/api/v1/inventory/batches/${fgBatchId}/trace`)
      .set('authorization', bearer(fixture.users.admin.id));
    expect(fgTraceResponse.status).toBe(200);
    const fgTrace = fgTraceResponse.body.data;

    expect(fgTrace.batch.batchNumber).toBe(fgBatchNumber);
    expect(fgTrace.trace.source).toMatchObject({
      type: 'PRODUCTION',
      workOrder: workOrder.number,
    });
    expect(fgTrace.trace.componentBatches).toHaveLength(1);
    expect(fgTrace.trace.componentBatches[0]).toMatchObject({
      batch: { id: rawBatchId, batchNumber: 'TRACE-DECCAN-001' },
      quantity: '10',
      uom: 'KG',
    });
    expect(fgTrace.trace.movements.map((movement: { referenceType: string }) => movement.referenceType)).toContain(
      'PRODUCTION_OUTPUT',
    );
    expect(
      fgTrace.trace.inspections.map((inspection: { type: string; status: string }) => ({
        type: inspection.type,
        status: inspection.status,
      })),
    ).toEqual(expect.arrayContaining([{ type: 'FINAL', status: 'PASSED' }]));

    // 7. Dispatch consumes the finished-goods batch and completes the work order.
    const dispatchResponse = await request(app)
      .post('/api/v1/dispatch')
      .set('authorization', bearer(fixture.users.admin.id))
      .send({
        plantId: fixture.plant.id,
        warehouseId: fixture.warehouse.id,
        workOrderId: workOrder.id,
        idempotencyKey: `trace-dispatch-${Date.now()}`,
        carrier: 'BlueDart',
        lines: [
          { itemId: fixture.finishedItem.id, batchId: fgBatchId, quantity: 4, uom: 'EA' },
        ],
      });
    expect(dispatchResponse.status).toBe(201);
    const dispatch = dispatchResponse.body.data as { id: string; dispatchNumber: string };

    const ready = await request(app)
      .post(`/api/v1/dispatch/${dispatch.id}/ready`)
      .set('authorization', bearer(fixture.users.admin.id));
    expect(ready.status).toBe(200);

    const shipped = await request(app)
      .post(`/api/v1/dispatch/${dispatch.id}/ship`)
      .set('authorization', bearer(fixture.users.admin.id))
      .send({ carrier: 'BlueDart', trackingNumber: 'BD-TRACE-1' });
    expect(shipped.status).toBe(200);

    const fgBalance = await prisma.inventoryBalance.findFirstOrThrow({
      where: { batchId: fgBatchId },
    });
    expect(Number(fgBalance.onHandQuantity)).toBe(0);

    const fgBatch = await prisma.batch.findUniqueOrThrow({ where: { id: fgBatchId } });
    expect(fgBatch.status).toBe('CONSUMED');

    const completedOrder = await prisma.workOrder.findUniqueOrThrow({ where: { id: workOrder.id } });
    expect(completedOrder.status).toBe('COMPLETED');

    const finalTrace = await request(app)
      .get(`/api/v1/inventory/batches/${fgBatchId}/trace`)
      .set('authorization', bearer(fixture.users.admin.id));
    expect(finalTrace.status).toBe(200);
    expect(finalTrace.body.data.trace.dispatched).toHaveLength(1);
    expect(finalTrace.body.data.trace.dispatched[0].dispatch.dispatchNumber).toBe(
      dispatch.dispatchNumber,
    );
    expect(
      finalTrace.body.data.trace.movements.map(
        (movement: { referenceType: string; quantityDelta: string }) => ({
          type: movement.referenceType,
          delta: movement.quantityDelta,
        }),
      ),
    ).toEqual(
      expect.arrayContaining([
        { type: 'PRODUCTION_OUTPUT', delta: '4' },
        { type: 'DISPATCH', delta: '-4' },
      ]),
    );
  });

  it('blocks consumption of a batch that failed incoming inspection', async () => {
    const fixture = await createFixture();
    const bom = await createApprovedBom(fixture, [
      { itemId: fixture.rawItem.id, quantity: 2, uom: 'KG' },
    ]);
    const po = await createApprovedPurchaseOrder(fixture, {
      itemId: fixture.rawItem.id,
      quantity: 4,
      uom: 'KG',
    });
    const receipt = await request(app)
      .post('/api/v1/goods-receipts')
      .set('authorization', bearer(fixture.users.operator.id))
      .send({
        purchaseOrderId: po.id,
        binId: fixture.bin.id,
        idempotencyKey: `hold-receipt-${Date.now()}`,
        lines: [
          {
            purchaseOrderLineId: po.lines[0]!.id,
            quantity: 4,
            acceptedQty: 4,
            rejectedQty: 0,
            lotNumber: 'TRACE-HOLD-001',
          },
        ],
      });
    expect(receipt.status).toBe(201);
    const batchId = receipt.body.data.lines[0].batch.id as string;

    const inspection = await prisma.qualityInspection.findFirstOrThrow({
      where: { batchId, type: 'INCOMING' },
    });
    const failed = await request(app)
      .post(`/api/v1/quality/${inspection.id}/complete`)
      .set('authorization', bearer(fixture.users.inspector.id))
      .send({ status: 'FAILED', rejectedQty: 0, notes: 'Hardness out of range' });
    expect(failed.status).toBe(200);
    expect(failed.body.data.batchStatus).toBe('HOLD');

    const workOrder = await createWorkOrder(fixture, bom.id, 2);
    const release = await request(app)
      .post(`/api/v1/work-orders/${workOrder.id}/release`)
      .set('authorization', bearer(fixture.users.planner.id));
    expect(release.status).toBe(409);
    expect(release.body.error.message).toMatch(/Insufficient stock/i);

    const reservations = await prisma.materialReservation.findMany();
    expect(reservations).toHaveLength(0);
    const balance = await prisma.inventoryBalance.findFirstOrThrow({ where: { batchId } });
    expect(Number(balance.onHandQuantity)).toBe(4);
    expect(Number(balance.reservedQuantity)).toBe(0);
  });
});
