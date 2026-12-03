import { randomUUID } from 'node:crypto';
import cors from 'cors';
import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { ServerConfig } from '../config/env';
import { RequestWithMeta, structuredRequestLogger } from '../utils/logger';
import { HttpError, sanitizedErrorHandler, StandardErrorCode } from './errorHandler';

export { HttpError, sanitizedErrorHandler, structuredRequestLogger };
export type { RequestWithMeta, StandardErrorCode };

export function attachRequestId(req: RequestWithMeta, res: Response, next: NextFunction): void {
  const id = req.header('x-request-id') || randomUUID();
  req.requestId = id;
  res.setHeader('x-request-id', id);
  next();
}

export function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-XSS-Protection', '0');
  if (req.secure || req.header('x-forwarded-proto') === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

export function corsAllowlist(config: ServerConfig) {
  const allowed = new Set(config.frontendOrigins);
  return cors({
    origin(origin, callback) {
      if (!origin) {
        callback(null, true);
        return;
      }
      const isAllowed =
        allowed.has(origin) ||
        (allowed.size === 0 &&
          config.nodeEnv !== 'production' &&
          origin.startsWith('http://localhost:'));
      if (isAllowed) {
        callback(null, true);
        return;
      }
      callback(new HttpError(403, 'Origin not allowed by CORS policy.', 'FORBIDDEN'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
  });
}

export function createRateLimiter(maxRequests: number, windowMs: number) {
  return rateLimit({
    windowMs,
    max: maxRequests,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req: RequestWithMeta, res) => {
      res.status(429).json({
        error: 'Rate limit exceeded. Please retry shortly.',
        code: 'RATE_LIMITED',
        requestId: req.requestId,
      });
    },
  });
}
