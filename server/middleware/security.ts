import { randomUUID } from 'node:crypto';
import cors from 'cors';
import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { ServerConfig } from '../config/env';

export type StandardErrorCode =
  | 'NOT_APPROVED'
  | 'STALE_VERSION'
  | 'QUOTE_MISMATCH'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'VALIDATION_ERROR'
  | 'MODEL_UNAVAILABLE';

export interface RequestWithMeta extends Request {
  requestId?: string;
}

export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: StandardErrorCode | string;
  constructor(statusCode: number, message: string, code: StandardErrorCode | string = 'VALIDATION_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function attachRequestId(req: RequestWithMeta, res: Response, next: NextFunction): void {
  const id = req.header('x-request-id') || randomUUID();
  req.requestId = id;
  res.setHeader('x-request-id', id);
  next();
}

/**
 * Structured JSON logger that NEVER logs request bodies, transcripts, audio, or credentials.
 */
export function structuredRequestLogger(
  req: RequestWithMeta,
  res: Response,
  next: NextFunction
): void {
  const startNs = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Number((process.hrtime.bigint() - startNs) / 1_000_000n);
    const entry = {
      level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      event: 'http_request',
      requestId: req.requestId || null,
      method: req.method,
      path: req.path,
      statusCode: res.statusCode,
      durationMs,
    };
    console.info(JSON.stringify(entry));
  });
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
      // Allow non-browser / same-origin requests without Origin header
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
        code: 'VALIDATION_ERROR',
        requestId: req.requestId,
      });
    },
  });
}

export function sanitizedErrorHandler(
  err: unknown,
  req: RequestWithMeta,
  res: Response,
  _next: NextFunction
): void {
  const requestId = req.requestId;

  if (err instanceof HttpError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      requestId,
    });
    return;
  }

  // Handle Express body-parser entity.too.large / SyntaxError without leaking internals
  const errObj = err as { status?: number; type?: string; code?: string };
  if (errObj?.type === 'entity.too.large' || errObj?.status === 413) {
    res.status(413).json({
      error: 'Request payload exceeds allowed size limit.',
      code: 'VALIDATION_ERROR',
      requestId,
    });
    return;
  }

  if (errObj?.type === 'entity.parse.failed' || (err instanceof SyntaxError && errObj?.status === 400)) {
    res.status(400).json({
      error: 'Malformed JSON request body.',
      code: 'VALIDATION_ERROR',
      requestId,
    });
    return;
  }

  // Never log PHI, transcripts, audio, or credentials; log only route, code, and requestId.
  const code = errObj?.code || 'MODEL_UNAVAILABLE';
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'unhandled_api_error',
      requestId: requestId || null,
      method: req.method,
      path: req.path,
      code,
    })
  );

  res.status(500).json({
    error: 'Internal server error',
    code: 'MODEL_UNAVAILABLE',
    requestId,
  });
}
