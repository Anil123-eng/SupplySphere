import { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import type { Request } from 'express';
import { prisma } from '../../db';
import { badRequest, conflict, notFound } from '../../lib/errors';

export interface InspectionResultInput {
  parameter: string;
  expectedValue: string;
  actualValue: string;
  passed: boolean;
}

export interface CompleteInspectionInput {
  status: 'PASSED' | 'FAILED' | 'ON_HOLD';
  rejectedQty: number;
  notes?: string;
  results: InspectionResultInput[];
}

export async function completeInspection(
  id: string,
  input: CompleteInspectionInput,
  req: Request,
) {
  return prisma.$transaction(
    async (tx) => {
      const inspection = await tx.qualityInspection.findUnique({
        where: { id },
        include: {
          batch: true,
          productionBatch: { include: { workOrder: true } },
          item: true,
        },
      });
      if (!inspection) throw notFound('Quality inspection');
      if (!['PENDING', 'ON_HOLD'].includes(inspection.status)) {
        throw conflict(`Inspection has already been completed (current: ${inspection.status})`);
      }
      if (input.rejectedQty > Number(inspection.sampledQty)) {
        throw badRequest('Rejected quantity cannot exceed sampled quantity');
      }
      if (input.results.some((result) => !result.parameter.trim())) {
        throw badRequest('Quality result parameter is required');
      }

      const updated = await tx.qualityInspection.update({
        where: { id },
        data: {
          status: input.status,
          rejectedQty: new Decimal(input.rejectedQty),
          notes: input.notes,
          inspectorId: req.auth!.userId,
          completedAt: new Date(),
          results: {
            create: input.results.map((result) => ({
              parameter: result.parameter,
              expectedValue: result.expectedValue,
              actualValue: result.actualValue,
              passed: result.passed,
            })),
          },
        },
        include: { results: true, batch: true, item: true },
      });

      if (inspection.batchId) {
        if (input.status === 'PASSED') {
          await tx.batch.update({ where: { id: inspection.batchId }, data: { status: 'AVAILABLE' } });
        } else {
          await tx.batch.update({ where: { id: inspection.batchId }, data: { status: 'HOLD' } });
        }
      }

      if (inspection.productionBatch) {
        if (input.status === 'PASSED') {
          await tx.productionBatch.update({
            where: { id: inspection.productionBatch.id },
            data: { status: 'AVAILABLE', releasedAt: new Date() },
          });
          await tx.workOrder.update({
            where: { id: inspection.productionBatch.workOrderId },
            data: { status: 'DISPATCH_READY', completedAt: new Date() },
          });
        } else {
          await tx.productionBatch.update({
            where: { id: inspection.productionBatch.id },
            data: { status: 'HOLD' },
          });
        }
      }

      return {
        inspection: updated,
        batchStatus:
          input.status === 'PASSED' ? 'AVAILABLE' : 'HOLD',
        workOrderStatus:
          inspection.productionBatch && input.status === 'PASSED' ? 'DISPATCH_READY' : undefined,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}
