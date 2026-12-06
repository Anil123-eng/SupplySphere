import { randomUUID } from 'node:crypto';
import express, { Router } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import { config } from './config';
import { logger } from './logger';
import { errorHandler, notFoundHandler } from './middleware/error';
import { globalRateLimit } from './middleware/rateLimit';
import { authenticate } from './middleware/auth';
import { metricsHandler, metricsMiddleware } from './metrics';
import { healthRouter } from './health';
import { registerApiDocs } from './swagger';
import { authRouter } from './modules/auth/routes';
import { suppliersRouter } from './modules/suppliers/routes';
import { itemsRouter } from './modules/items/routes';
import { warehousesRouter } from './modules/warehouses/routes';
import { procurementRouter } from './modules/procurement/routes';
import { receiptsRouter } from './modules/receipts/routes';
import { inventoryRouter } from './modules/inventory/routes';
import { bomRouter } from './modules/bom/routes';
import { productionRouter } from './modules/production/routes';
import { qualityRouter } from './modules/quality/routes';
import { dispatchRouter } from './modules/dispatch/routes';
import { reportsRouter } from './modules/reports/routes';
import { planningRouter } from './modules/planning/routes';
import { integrationsRouter } from './modules/integrations/routes';
import { webhookRouter } from './modules/integrations/webhook';
import { adminRouter } from './modules/admin/routes';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

  app.use((req, res, next) => {
    const incoming = req.header('x-request-id');
    const safeIncoming = incoming?.match(/^[A-Za-z0-9._-]{8,100}$/) ? incoming : undefined;
    req.requestId = safeIncoming ?? randomUUID();
    res.setHeader('x-request-id', req.requestId);
    next();
  });

  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as express.Request).requestId,
      customProps: (req) => ({ requestId: (req as express.Request).requestId }),
      autoLogging: {
        ignore: (req) => req.url === '/health/live' || req.url === '/health/ready' || req.url === '/metrics',
      },
      serializers: {
        req: (req) => ({ method: req.method, url: req.url, id: req.id }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(metricsMiddleware);

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || config.corsOrigins.includes(origin)) return callback(null, true);
        return callback(new Error('Origin not allowed by CORS'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['content-type', 'authorization', 'x-request-id', 'idempotency-key'],
      exposedHeaders: ['x-request-id', 'idempotent-replay', 'content-disposition'],
    }),
  );

  // Raw webhook route must be mounted before the JSON body parser.
  app.use('/api/v1/webhooks', webhookRouter);
  app.use('/health', healthRouter);
  app.get('/metrics', metricsHandler);

  app.use(express.json({ limit: '2mb' }));
  app.use(express.text({ type: ['text/csv', 'text/plain'], limit: '2mb' }));
  app.use(cookieParser());
  app.use(globalRateLimit);

  app.get('/', (_req, res) => {
    res.json({
      data: {
        service: 'SupplySphere API',
        version: config.version,
        docs: config.docsEnabled ? '/api-docs' : null,
        health: '/health/ready',
      },
    });
  });

  registerApiDocs(app);
  app.use('/api/v1/auth', authRouter);

  const api = Router();
  api.use(authenticate);
  api.use('/suppliers', suppliersRouter);
  api.use('/items', itemsRouter);
  api.use('/warehouses', warehousesRouter);
  api.use('/purchase-orders', procurementRouter);
  api.use('/goods-receipts', receiptsRouter);
  api.use('/inventory', inventoryRouter);
  api.use('/boms', bomRouter);
  api.use('/work-orders', productionRouter);
  api.use('/quality', qualityRouter);
  api.use('/dispatch', dispatchRouter);
  api.use('/reports', reportsRouter);
  api.use('/planning', planningRouter);
  api.use('/integrations', integrationsRouter);
  api.use('/admin', adminRouter);
  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
