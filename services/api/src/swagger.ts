import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import YAML from 'yaml';
import swaggerUi from 'swagger-ui-express';
import { config } from './config';
import { logger } from './logger';

export function registerApiDocs(app: Express): void {
  if (!config.docsEnabled) return;
  const candidates = [
    path.resolve(process.cwd(), 'openapi.yaml'),
    path.resolve(__dirname, '../openapi.yaml'),
    path.resolve(__dirname, '../../services/api/openapi.yaml'),
  ];
  const file = candidates.find((candidate) => fs.existsSync(candidate));
  if (!file) {
    logger.warn({ candidates }, 'OpenAPI document not found; API docs disabled');
    return;
  }
  const document = YAML.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  app.get('/api-docs.json', (_req, res) => {
    res.json(document);
  });
  app.use(
    '/api-docs',
    swaggerUi.serve,
    swaggerUi.setup(document, {
      customSiteTitle: 'SupplySphere API',
      swaggerOptions: { persistAuthorization: true, displayRequestDuration: true },
    }),
  );
}
