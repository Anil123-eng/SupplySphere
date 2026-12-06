import { createServer } from 'node:http';
import { createApp } from './app';
import { config } from './config';
import { disconnectDatabase } from './db';
import { logger } from './logger';
import { closeQueue } from './jobs/queue';

const app = createApp();
const server = createServer(app);

server.listen(config.port, () => {
  logger.info(
    { port: config.port, environment: config.env, version: config.version },
    'SupplySphere API listening',
  );
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'graceful shutdown started');
  const hardExit = setTimeout(() => {
    logger.error('graceful shutdown timed out; forcing exit');
    process.exit(1);
  }, 15_000);
  hardExit.unref();

  server.close(async (error) => {
    if (error) logger.error({ err: error }, 'error while closing HTTP server');
    try {
      await closeQueue();
      await disconnectDatabase();
      logger.info('graceful shutdown complete');
      process.exit(error ? 1 : 0);
    } catch (closeError) {
      logger.error({ err: closeError }, 'error during shutdown cleanup');
      process.exit(1);
    }
  });
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'unhandled promise rejection');
});
process.on('uncaughtException', (error) => {
  logger.fatal({ err: error }, 'uncaught exception');
  void shutdown('uncaughtException');
});
