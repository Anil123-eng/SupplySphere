import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { config } from '../config';
import { logger } from '../logger';

export const INTEGRATION_QUEUE = 'supplysphere-integrations';

let connection: IORedis | null = null;
let integrationQueue: Queue | null = null;

export function getRedisConnection(): IORedis | null {
  if (!config.redisUrl) return null;
  if (!connection) {
    connection = new IORedis(config.redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      lazyConnect: true,
    });
    connection.on('error', (error) => logger.warn({ err: error }, 'redis connection error'));
  }
  return connection;
}

export function getIntegrationQueue(): Queue | null {
  const redis = getRedisConnection();
  if (!redis) return null;
  if (!integrationQueue) {
    integrationQueue = new Queue(INTEGRATION_QUEUE, {
      connection: redis,
      defaultJobOptions: {
        attempts: 4,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 500,
        removeOnFail: 1000,
      },
    });
  }
  return integrationQueue;
}

export async function enqueueIntegration(jobId: string): Promise<boolean> {
  const queue = getIntegrationQueue();
  if (!queue) return false;
  await queue.add('integration-job', { jobId }, { jobId: `integration:${jobId}` });
  return true;
}

export async function closeQueue(): Promise<void> {
  if (integrationQueue) await integrationQueue.close();
  if (connection) {
    connection.disconnect();
    connection = null;
  }
  integrationQueue = null;
}
