/**
 * Vitest bootstrap.
 *
 * Every test file runs against a dedicated PostgreSQL database (never the dev
 * database). The schema is created by `prisma migrate deploy` (see the
 * `db:test:prepare` script). Tables are truncated before each test file so
 * files remain independent even though they run sequentially.
 */
import { afterAll, beforeAll } from 'vitest';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://supplysphere:localdevpassword@localhost:5432/supplysphere_test?schema=public';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = TEST_DATABASE_URL;
// The Prisma schema declares directUrl; point it at the same test database so
// migrations and the client never fall back to a missing DIRECT_URL.
process.env.DIRECT_URL = process.env.DIRECT_URL ?? TEST_DATABASE_URL;
process.env.JWT_ACCESS_SECRET = 'test-access-secret-that-is-long-enough-for-hs256';
process.env.DOCS_ENABLED = 'false';
process.env.LOG_LEVEL = process.env.TEST_LOG_LEVEL ?? 'silent';
process.env.CORS_ORIGIN = 'http://localhost:3000';
process.env.PYTHON_SERVICE_TOKEN = 'test-python-token';
process.env.INTEGRATION_HMAC_SECRET = 'test-integration-hmac-secret';
// Redis is not required for the integration tests; BullMQ must not connect.
delete process.env.REDIS_URL;

let disconnect: (() => Promise<void>) | undefined;

beforeAll(async () => {
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient();
  disconnect = () => prisma.$disconnect();

  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;
  if (tables.length > 0) {
    const list = tables.map((table) => `"${table.tablename}"`).join(', ');
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
  }
});

afterAll(async () => {
  await disconnect?.();
});
