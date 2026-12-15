import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import { AppError } from '@orch/shared';
import { logger } from '../../lib/logging.js';
import type { Services } from '../services.js';

/** Attach a request id and the services container to every request. */
export function baseContext(services: Services): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    req.services = services;
    req.requestId =
      (req.headers['x-request-id'] as string | undefined) ?? randomUUID();
    next();
  };
}

/** Wrap an async handler so rejected promises reach the error middleware. */
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

/** Terminal error handler: maps AppError to its status, hides internals. */
export function errorHandler(): (
  err: unknown,
  req: Request,
  res: Response,
  next: NextFunction,
) => void {
  return (err, req, res, _next) => {
    if (res.headersSent) return;
    if (err instanceof AppError) {
      res.status(err.status).json({
        ok: false,
        error: err.code,
        message: err.expose ? err.message : 'Request failed',
        details: err.details,
      });
      if (!err.expose) {
        logger.error({ err, requestId: req.requestId }, 'internal error');
      }
      return;
    }
    logger.error({ err, requestId: req.requestId }, 'unhandled error');
    res.status(500).json({ ok: false, error: 'internal_error', message: 'Internal error' });
  };
}
