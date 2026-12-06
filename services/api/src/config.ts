import 'dotenv/config';
import { z } from 'zod';

const booleanFromString = z
  .enum(['true', 'false'])
  .optional()
  .transform((value) => value === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_VERSION: z.string().default('1.0.0'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().url().optional(),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  LOG_LEVEL: z.string().default('info'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  DOCS_ENABLED: booleanFromString,
  PLANNING_SERVICE_URL: z.string().url().default('http://localhost:8001'),
  ANALYTICS_SERVICE_URL: z.string().url().default('http://localhost:8002'),
  PYTHON_SERVICE_TOKEN: z.string().default(''),
  SUPPLIER_API_URL: z.string().url().default('http://localhost:4010'),
  SHIPPING_API_URL: z.string().url().default('http://localhost:4010'),
  INTEGRATION_HMAC_SECRET: z.string().default('development-hmac-secret'),
  INTEGRATION_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  INTEGRATION_MAX_RETRIES: z.coerce.number().int().min(0).max(10).default(3),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    .join('; ');
  throw new Error(`Invalid environment configuration: ${details}`);
}

export const config = {
  env: parsed.data.NODE_ENV,
  isProduction: parsed.data.NODE_ENV === 'production',
  isTest: parsed.data.NODE_ENV === 'test',
  version: parsed.data.APP_VERSION,
  port: parsed.data.PORT,
  databaseUrl: parsed.data.DATABASE_URL,
  redisUrl: parsed.data.REDIS_URL,
  corsOrigins: parsed.data.CORS_ORIGIN.split(',').map((origin) => origin.trim()),
  jwtAccessSecret: parsed.data.JWT_ACCESS_SECRET,
  accessTokenTtl: parsed.data.ACCESS_TOKEN_TTL,
  refreshTokenTtlDays: parsed.data.REFRESH_TOKEN_TTL_DAYS,
  logLevel: parsed.data.LOG_LEVEL,
  trustProxy: parsed.data.TRUST_PROXY,
  docsEnabled: parsed.data.DOCS_ENABLED ?? !parsed.data.NODE_ENV.startsWith('prod'),
  planningServiceUrl: parsed.data.PLANNING_SERVICE_URL,
  analyticsServiceUrl: parsed.data.ANALYTICS_SERVICE_URL,
  pythonServiceToken: parsed.data.PYTHON_SERVICE_TOKEN,
  supplierApiUrl: parsed.data.SUPPLIER_API_URL,
  shippingApiUrl: parsed.data.SHIPPING_API_URL,
  integrationHmacSecret: parsed.data.INTEGRATION_HMAC_SECRET,
  integrationTimeoutMs: parsed.data.INTEGRATION_TIMEOUT_MS,
  integrationMaxRetries: parsed.data.INTEGRATION_MAX_RETRIES,
} as const;
