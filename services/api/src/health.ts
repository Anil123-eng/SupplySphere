import { Router } from 'express';
import { prisma } from './db';
import { logger } from './logger';
import { config } from './config';

export const healthRouter = Router();

healthRouter.get('/live', (_req, res) => {
  res.status(200).json({ status: 'alive', service: 'supplysphere-api', version: config.version });
});

healthRouter.get('/ready', async (_req, res) => {
  let database = false;
  let redis: 'ok' | 'unavailable' | 'not_configured' = config.redisUrl ? 'unavailable' : 'not_configured';
  try {
    await prisma.$queryRaw`SELECT 1`;
    database = true;
  } catch (error) {
    logger.error({ err: error }, 'readiness database check failed');
  }
  if (config.redisUrl) {
    try {
      const { getRedisConnection } = await import('./jobs/queue');
      const connection = getRedisConnection();
      if (connection) {
        if (connection.status === 'wait') await connection.connect();
        const pong = await connection.ping();
        if (pong === 'PONG') redis = 'ok';
      }
    } catch (error) {
      logger.warn({ err: error }, 'readiness redis check failed');
    }
  }
  const ready = database;
  res.status(ready ? 200 : 503).json({
    status: ready ? (redis === 'unavailable' ? 'degraded' : 'ready') : 'not_ready',
    checks: { database, redis },
    version: config.version,
    timestamp: new Date().toISOString(),
  });
});
