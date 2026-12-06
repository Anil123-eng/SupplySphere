import { Worker } from 'bullmq';
import IORedis from 'ioredis';
import { config } from './config';
import { disconnectDatabase } from './db';
import { logger } from './logger';
import { INTEGRATION_QUEUE } from './jobs/queue';
import { executeIntegrationJob } from './modules/integrations/service';

if (!config.redisUrl) {
  logger.fatal('REDIS_URL is required for the integration worker');
  process.exit(1);
}

const connection = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });

export const worker = new Worker(
  INTEGRATION_QUEUE,
  async (job) => {
    logger.info({ jobId: job.id, data: job.data }, 'processing integration job');
    await executeIntegrationJob(job.data.jobId as string);
  },
  {
    connection,
    concurrency: 2,
    limiter: { max: 10, duration: 1000 },
  },
);

worker.on('completed', (job) => logger.info({ jobId: job.id }, 'integration job completed'));
worker.on('failed', (job, error) =>
  logger.error({ jobId: job?.id, err: error }, 'integration job failed in worker'),
);
worker.on('error', (error) => logger.error({ err: error }, 'worker error'));

logger.info({ queue: INTEGRATION_QUEUE }, 'integration worker started');

let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  logger.info({ signal }, 'worker shutting down');
  await worker.close();
  connection.disconnect();
  await disconnectDatabase();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
