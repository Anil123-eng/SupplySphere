import type { ErrorRequestHandler, RequestHandler } from 'express';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { logger } from '../logger';
import { AppError, serviceUnavailable } from '../lib/errors';
import { ExternalServiceError } from '../lib/external';
import { isSerializationFailure } from '../lib/prismaErrors';

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'Route not found',
      requestId: req.requestId,
    },
  });
};

function configSafeUpstreamDetails(error: ExternalServiceError) {
  return { upstreamStatus: error.status, retryable: error.retryable };
}

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'An unexpected error occurred';
  let details: unknown;

  if (error instanceof AppError) {
    status = error.status;
    code = error.code;
    message = error.message;
    details = error.details;
  } else if (error instanceof ZodError) {
    status = 422;
    code = 'VALIDATION_ERROR';
    message = 'Request validation failed';
    details = error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
  } else if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      status = 409;
      code = 'DUPLICATE_RESOURCE';
      message = 'A record with these unique values already exists';
      details = { fields: error.meta?.target };
    } else if (error.code === 'P2025') {
      status = 404;
      code = 'NOT_FOUND';
      message = 'The requested record was not found';
    } else if (error.code === 'P2003') {
      status = 409;
      code = 'REFERENCE_CONFLICT';
      message = 'The operation conflicts with a related record';
    } else if (error.code === 'P2034' || (error.code === 'P2010' && isSerializationFailure(error))) {
      status = 409;
      code = 'CONCURRENT_WRITE_CONFLICT';
      message = 'A concurrent update conflicted with this request; retry the operation';
    } else if (error.code === 'P2028') {
      status = 503;
      code = 'TRANSACTION_TIMEOUT';
      message = 'The transaction took too long and was rolled back; retry the operation';
    }
  } else if (error instanceof Error && (error as Error & { code?: string }).code === 'INVALID_TRANSITION') {
    status = 409;
    code = 'INVALID_STATE_TRANSITION';
    message = error.message;
  } else if (error instanceof ExternalServiceError) {
    status = error.status === 0 || error.retryable ? 502 : 400;
    code = 'UPSTREAM_SERVICE_ERROR';
    message = 'An external service failed or returned an invalid response';
    details = configSafeUpstreamDetails(error);
  } else if (error instanceof Error && error.name === 'TimeoutError') {
    status = 504;
    code = 'UPSTREAM_TIMEOUT';
    message = 'An upstream dependency timed out';
  } else if (error instanceof Error && error.name === 'AggregateError') {
    const unavailable = serviceUnavailable('A dependency is temporarily unavailable');
    status = unavailable.status;
    code = unavailable.code;
    message = unavailable.message;
  }

  if (status >= 500) {
    logger.error(
      { err: error, requestId: req.requestId, method: req.method, path: req.path },
      'unhandled request error',
    );
  } else {
    logger.info(
      { requestId: req.requestId, method: req.method, path: req.path, status, code },
      'request rejected',
    );
  }

  res.status(status).json({
    error: {
      code,
      message,
      ...(details ? { details } : {}),
      requestId: req.requestId,
    },
  });
};
