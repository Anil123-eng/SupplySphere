import rateLimit from 'express-rate-limit';
import { config } from '../config';

export const globalRateLimit = rateLimit({
  windowMs: 60_000,
  limit: config.isTest ? 10_000 : 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many requests. Try again shortly.',
    },
  },
});

export const loginRateLimit = rateLimit({
  windowMs: 15 * 60_000,
  limit: config.isTest ? 1_000 : 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many login attempts. Try again later.',
    },
  },
});

export const registerRateLimit = rateLimit({
  windowMs: 60 * 60_000,
  limit: config.isTest ? 1_000 : 1_000,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many registration attempts. Try again later.',
    },
  },
});
