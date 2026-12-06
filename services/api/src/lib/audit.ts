import type { Prisma, PrismaClient } from '@prisma/client';
import type { Request } from 'express';

type Db = PrismaClient | Prisma.TransactionClient;

export async function audit(
  db: Db,
  req: Request,
  data: {
    action: string;
    entityType: string;
    entityId: string;
    plantId?: string | null;
    warehouseId?: string | null;
    before?: unknown;
    after?: unknown;
  },
): Promise<void> {
  await db.auditLog.create({
    data: {
      actorId: req.auth?.userId ?? '00000000-0000-0000-0000-000000000000',
      action: data.action,
      entityType: data.entityType,
      entityId: data.entityId,
      plantId: data.plantId ?? null,
      warehouseId: data.warehouseId ?? null,
      before: (data.before ?? undefined) as Prisma.InputJsonValue | undefined,
      after: (data.after ?? undefined) as Prisma.InputJsonValue | undefined,
      requestId: req.requestId,
      ipAddress: req.ip,
    },
  });
}
