import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import {
  app,
  bearer,
  createApprovedBom,
  createFixture,
  createStock,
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
      priority: 2,
    });
  expect(response.status).toBe(201);
  return response.body.data as { id: string; number: string };
}

beforeEach(async () => {
  await truncateAll();
});

describe('raw material over-allocation prevention', () => {
  it('refuses a second release when the first reservation depleted available stock', async () => {
    const fixture = await createFixture();
    await createStock(fixture, { itemId: fixture.componentItem.id, quantity: 10 });
    const bom = await createApprovedBom(fixture, [
      { itemId: fixture.componentItem.id, quantity: 10, uom: 'PCS' },
    ]);
    const first = await createWorkOrder(fixture, bom.id, 1);
    const second = await createWorkOrder(fixture, bom.id, 1);

    const released = await request(app)
      .post(`/api/v1/work-orders/${first.id}/release`)
      .set('authorization', bearer(fixture.users.planner.id));
    expect(released.status).toBe(200);
    expect(released.body.data.workOrder.status).toBe('RELEASED');

    const refused = await request(app)
      .post(`/api/v1/work-orders/${second.id}/release`)
      .set('authorization', bearer(fixture.users.planner.id));
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('CONFLICT');
    expect(refused.body.error.message).toMatch(/Insufficient stock/i);
    expect(refused.body.error.details).toMatchObject({
      sku: fixture.componentItem.sku,
      shortfall: '10',
    });

    const balance = await prisma.inventoryBalance.findFirstOrThrow({
      where: { itemId: fixture.componentItem.id },
    });
    expect(Number(balance.onHandQuantity)).toBe(10);
    expect(Number(balance.reservedQuantity)).toBe(10);

    const reservations = await prisma.materialReservation.findMany();
    expect(reservations).toHaveLength(1);
    expect(reservations[0]!.workOrderId).toBe(first.id);

    const secondOrder = await prisma.workOrder.findUniqueOrThrow({ where: { id: second.id } });
    expect(secondOrder.status).toBe('DRAFT');

    const reconcilled = await request(app)
      .get('/api/v1/inventory/reconcile')
      .set('authorization', bearer(fixture.users.admin.id));
    expect(reconcilled.status).toBe(200);
    expect(reconcilled.body.data.status).toBe('HEALTHY');
  });

  it('serialises concurrent releases and never reserves more than available', async () => {
    const fixture = await createFixture();
    await createStock(fixture, { itemId: fixture.componentItem.id, quantity: 10 });
    const bom = await createApprovedBom(fixture, [
      { itemId: fixture.componentItem.id, quantity: 10, uom: 'PCS' },
    ]);
    const first = await createWorkOrder(fixture, bom.id, 1);
    const second = await createWorkOrder(fixture, bom.id, 1);

    const responses = await Promise.all([
      request(app)
        .post(`/api/v1/work-orders/${first.id}/release`)
        .set('authorization', bearer(fixture.users.planner.id)),
      request(app)
        .post(`/api/v1/work-orders/${second.id}/release`)
        .set('authorization', bearer(fixture.users.planner.id)),
    ]);

    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([200, 409]);

    const winner = responses.find((response) => response.status === 200)!;
    const loser = responses.find((response) => response.status === 409)!;
    expect(['CONFLICT', 'CONCURRENT_WRITE_CONFLICT']).toContain(loser.body.error.code);

    const balance = await prisma.inventoryBalance.findFirstOrThrow({
      where: { itemId: fixture.componentItem.id },
    });
    expect(Number(balance.onHandQuantity)).toBe(10);
    expect(Number(balance.reservedQuantity)).toBe(10);
    expect(Number(balance.reservedQuantity)).toBeLessThanOrEqual(Number(balance.onHandQuantity));

    const allocations = await prisma.reservationAllocation.findMany();
    const reserved = allocations.reduce((sum, allocation) => sum + Number(allocation.quantity), 0);
    expect(reserved).toBe(10);

    const reservations = await prisma.materialReservation.findMany({
      where: { status: 'ACTIVE' },
    });
    expect(reservations).toHaveLength(1);
    expect(reservations[0]!.workOrderId).toBe(winner.body.data.workOrder.id);

    const orders = await prisma.workOrder.findMany({
      where: { id: { in: [first.id, second.id] } },
    });
    const statusesInDb = orders.map((order) => order.status).sort();
    expect(statusesInDb).toEqual(['DRAFT', 'RELEASED']);

    const reconcile = await request(app)
      .get('/api/v1/inventory/reconcile')
      .set('authorization', bearer(fixture.users.admin.id));
    expect(reconcile.status).toBe(200);
    expect(reconcile.body.data.status).toBe('HEALTHY');
    expect(reconcile.body.data.mismatches).toHaveLength(0);
    expect(reconcile.body.data.invalidBalances).toHaveLength(0);
  });
});

describe('dispatch stock protection', () => {
  it('never lets concurrent shipments drive stock negative', async () => {
    const fixture = await createFixture();
    const { batch } = await createStock(fixture, {
      itemId: fixture.finishedItem.id,
      quantity: 10,
      binId: fixture.fgBin.id,
    });

    const createDispatch = async (key: string) => {
      const response = await request(app)
        .post('/api/v1/dispatch')
        .set('authorization', bearer(fixture.users.admin.id))
        .send({
          plantId: fixture.plant.id,
          warehouseId: fixture.warehouse.id,
          idempotencyKey: key,
          carrier: 'BlueDart',
          lines: [
            {
              itemId: fixture.finishedItem.id,
              batchId: batch.id,
              quantity: 8,
              uom: 'EA',
            },
          ],
        });
      expect(response.status).toBe(201);
      return response.body.data as { id: string; dispatchNumber: string };
    };

    const dispatchA = await createDispatch('dispatch-concurrency-a');
    const dispatchB = await createDispatch('dispatch-concurrency-b');

    for (const dispatch of [dispatchA, dispatchB]) {
      const ready = await request(app)
        .post(`/api/v1/dispatch/${dispatch.id}/ready`)
        .set('authorization', bearer(fixture.users.admin.id));
      expect(ready.status).toBe(200);
    }

    const shipments = await Promise.all([
      request(app)
        .post(`/api/v1/dispatch/${dispatchA.id}/ship`)
        .set('authorization', bearer(fixture.users.admin.id))
        .send({ carrier: 'BlueDart', trackingNumber: 'BD-0001' }),
      request(app)
        .post(`/api/v1/dispatch/${dispatchB.id}/ship`)
        .set('authorization', bearer(fixture.users.admin.id))
        .send({ carrier: 'BlueDart', trackingNumber: 'BD-0002' }),
    ]);

    expect(shipments.map((response) => response.status).sort()).toEqual([200, 409]);

    const balance = await prisma.inventoryBalance.findFirstOrThrow({
      where: { batchId: batch.id },
    });
    expect(Number(balance.onHandQuantity)).toBe(2);
    expect(Number(balance.onHandQuantity)).toBeGreaterThanOrEqual(0);

    const ledger = await prisma.stockLedgerEntry.findMany({
      where: { batchId: batch.id, referenceType: 'DISPATCH' },
    });
    const shipped = ledger.reduce((sum, entry) => sum + Number(entry.quantityDelta), 0);
    expect(shipped).toBe(-8);

    const stored = await prisma.dispatch.findMany({
      where: { id: { in: [dispatchA.id, dispatchB.id] } },
    });
    expect(stored.map((dispatch) => dispatch.status).sort()).toEqual(['DISPATCHED', 'READY']);
  });
});
