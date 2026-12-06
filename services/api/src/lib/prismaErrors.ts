import { Prisma } from '@prisma/client';

const SERIALIZATION_SQL_STATES = new Set(['40001', '40P01']);

/**
 * Prisma maps PostgreSQL serialization failures and deadlocks to different
 * codes depending on the query path:
 *  - interactive transactions: P2034
 *  - raw queries (`SELECT ... FOR UPDATE`): P2010 with meta.code 40001/40P01
 * Both mean "another transaction won the race; retry or surface a conflict".
 */
export function isSerializationFailure(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (error.code === 'P2034') return true;
  if (error.code === 'P2010') {
    const meta = error.meta as { code?: string } | undefined;
    return typeof meta?.code === 'string' && SERIALIZATION_SQL_STATES.has(meta.code);
  }
  return false;
}
