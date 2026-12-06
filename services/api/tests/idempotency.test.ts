import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import {
  app,
  bearer,
  createApprovedPurchaseOrder,
  createFixture,
  truncateAll,
} from './helpers/fixture';

const endpoint = '/api/v1/goods-receipts';

beforeEach(async () => {
  await truncateAll();
});

describe('goods receipt idempotency', () => {
  it('replays a duplicate submission without double-posting stock or ledger entries', async () => {
    const fixture = await createFixture();
    const po = await createApprovedPurchaseOrder(fixture, {
      itemId: fixture.rawItem.id,
      quantity: 50,
      uom: 'KG',
    });
    const payload = {
      purchaseOrderId: po.id,
      binId: fixture.bin.id,
      idempotencyKey: 'receipt-idempotency-0001',
      lines: [
        {
          purchaseOrderLineId: po.lines[0]!.id,
          quantity: 50,
          acceptedQty: 50,
          rejectedQty: 0,
          lotNumber: 'DECCAN-LOT-0001',
        },
      ],
    };

    const first = await request(app)
      .post(endpoint)
      .set('authorization', bearer(fixture.users.operator.id))
      .send(payload);

    expect(first.status).toBe(201);
    expect(first.headers['idempotent-replay']).toBe('false');
    expect(first.body.data.receiptNumber).toMatch(/^GR-/);

    const second = await request(app)
      .post(endpoint)
      .set('authorization', bearer(fixture.users.operator.id))
      .send(payload);

    expect(second.status).toBe(200);
    expect(second.headers['idempotent-replay']).toBe('true');
    expect(second.body.data.id).toBe(first.body.data.id);

    expect(await prisma.goodsReceipt.count()).toBe(1);
    expect(await prisma.batch.count()).toBe(1);

    const balances = await prisma.inventoryBalance.findMany();
    expect(balances).toHaveLength(1);
    expect(Number(balances[0]!.onHandQuantity)).toBe(50);

    const ledger = await prisma.stockLedgerEntry.findMany({
      where: { referenceType: 'GOODS_RECEIPT' },
    });
    expect(ledger).toHaveLength(1);
    expect(Number(ledger[0]!.quantityDelta)).toBe(50);

    const line = await prisma.purchaseOrderLine.findUniqueOrThrow({
      where: { id: po.lines[0]!.id },
    });
    expect(Number(line.receivedQty)).toBe(50);

    const stored = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
    expect(stored.status).toBe('RECEIVED');
  });

  it('serialises concurrent duplicates so exactly one stock movement is posted', async () => {
    const fixture = await createFixture();
    const po = await createApprovedPurchaseOrder(fixture, {
      itemId: fixture.rawItem.id,
      quantity: 30,
      uom: 'KG',
    });
    const payload = {
      purchaseOrderId: po.id,
      binId: fixture.bin.id,
      idempotencyKey: 'receipt-idempotency-concurrent',
      lines: [
        {
          purchaseOrderLineId: po.lines[0]!.id,
          quantity: 30,
          acceptedQty: 30,
          rejectedQty: 0,
          lotNumber: 'DECCAN-LOT-CONCURRENT',
        },
      ],
    };

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post(endpoint)
          .set('authorization', bearer(fixture.users.operator.id))
          .send(payload),
      ),
    );

    expect(responses.every((response) => [200, 201].includes(response.status))).toBe(true);
    expect(responses.filter((response) => response.status === 201)).toHaveLength(1);

    const receiptIds = new Set(responses.map((response) => response.body.data.id as string));
    expect(receiptIds.size).toBe(1);

    expect(await prisma.goodsReceipt.count()).toBe(1);
    expect(await prisma.batch.count()).toBe(1);
    expect(await prisma.stockLedgerEntry.count()).toBe(1);
    expect(await prisma.qualityInspection.count()).toBe(1);

    const balances = await prisma.inventoryBalance.findMany();
    expect(balances).toHaveLength(1);
    expect(Number(balances[0]!.onHandQuantity)).toBe(30);
    expect(Number(balances[0]!.reservedQuantity)).toBe(0);

    const line = await prisma.purchaseOrderLine.findUniqueOrThrow({
      where: { id: po.lines[0]!.id },
    });
    expect(Number(line.receivedQty)).toBe(30);
  });

  it('refuses a second receipt that would exceed the ordered quantity', async () => {
    const fixture = await createFixture();
    const po = await createApprovedPurchaseOrder(fixture, {
      itemId: fixture.rawItem.id,
      quantity: 10,
      uom: 'KG',
    });
    const line = po.lines[0]!;

    const first = await request(app)
      .post(endpoint)
      .set('authorization', bearer(fixture.users.operator.id))
      .send({
        purchaseOrderId: po.id,
        binId: fixture.bin.id,
        idempotencyKey: 'receipt-over-0001',
        lines: [{ purchaseOrderLineId: line.id, quantity: 6, acceptedQty: 6, rejectedQty: 0 }],
      });
    expect(first.status).toBe(201);

    const second = await request(app)
      .post(endpoint)
      .set('authorization', bearer(fixture.users.operator.id))
      .send({
        purchaseOrderId: po.id,
        binId: fixture.bin.id,
        idempotencyKey: 'receipt-over-0002',
        lines: [{ purchaseOrderLineId: line.id, quantity: 6, acceptedQty: 6, rejectedQty: 0 }],
      });
    expect(second.status).toBe(409);

    expect(await prisma.goodsReceipt.count()).toBe(1);
    const balances = await prisma.inventoryBalance.findMany();
    expect(balances).toHaveLength(1);
    expect(Number(balances[0]!.onHandQuantity)).toBe(6);

    const after = await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: line.id } });
    expect(Number(after.receivedQty)).toBe(6);
  });
});
