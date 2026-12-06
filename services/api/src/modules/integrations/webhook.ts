import { Router, raw } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../../db';
import { logger } from '../../logger';
import { badRequest, unauthorized } from '../../lib/errors';
import { verifySignature } from '../../lib/external';
import { asyncHandler } from '../../lib/asyncHandler';

interface ShipmentWebhook {
  eventId: string;
  eventType: string;
  dispatchNumber?: string;
  trackingNumber?: string;
  carrier?: string;
  occurredAt?: string;
}

export const webhookRouter = Router();

webhookRouter.post(
  '/shipping',
  raw({ type: 'application/json', limit: '256kb' }),
  asyncHandler(async (req, res) => {
    const timestamp = req.header('x-request-timestamp') ?? '';
    const signature = req.header('x-signature') ?? '';
    if (!timestamp || !signature) throw unauthorized('Missing webhook signature headers');
    const age = Math.abs(Date.now() - Number(timestamp));
    if (!Number.isFinite(age) || age > 5 * 60_000) throw unauthorized('Webhook timestamp expired');
    const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    if (!verifySignature(rawBody, timestamp, signature)) {
      logger.warn({ ip: req.ip }, 'rejected webhook with invalid signature');
      throw unauthorized('Invalid webhook signature');
    }
    let payload: ShipmentWebhook;
    try {
      payload = JSON.parse(rawBody) as ShipmentWebhook;
    } catch {
      throw badRequest('Invalid JSON webhook body');
    }
    if (!payload.eventId || !payload.eventType) throw badRequest('eventId and eventType are required');

    const duplicate = await prisma.webhookEvent.findUnique({
      where: { provider_externalId: { provider: 'shipping', externalId: payload.eventId } },
    });
    if (duplicate) {
      res.status(200).json({ data: { received: true, duplicate: true } });
      return;
    }

    const event = await prisma.webhookEvent.create({
      data: {
        provider: 'shipping',
        externalId: payload.eventId,
        eventType: payload.eventType,
        payload: payload as unknown as Prisma.InputJsonValue,
        signatureValid: true,
        status: 'RECEIVED',
      },
    });

    try {
      if (payload.eventType === 'shipment.updated' && payload.dispatchNumber) {
        await prisma.dispatch.updateMany({
          where: { dispatchNumber: payload.dispatchNumber },
          data: {
            trackingNumber: payload.trackingNumber,
            carrier: payload.carrier,
          },
        });
      }
      await prisma.webhookEvent.update({
        where: { id: event.id },
        data: { status: 'PROCESSED', processedAt: new Date() },
      });
    } catch (error) {
      await prisma.webhookEvent.update({
        where: { id: event.id },
        data: {
          status: 'FAILED',
          error: error instanceof Error ? error.message.slice(0, 2000) : 'Unknown error',
        },
      });
      throw error;
    }
    res.status(202).json({ data: { received: true, eventId: event.id } });
  }),
);
