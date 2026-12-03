import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { ServerConfig } from '../config/env';

export interface RequestWithMeta extends Request {
  requestId?: string;
}

export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: string;
  constructor(statusCode: number, message: string, code = 'HTTP_ERROR') {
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
  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.header('origin');
    if (origin && (allowed.has(origin) || (config.nodeEnv !== 'production' && origin.startsWith('http://localhost:')))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Request-Id');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  };
}

export function createRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (entry.count >= maxRequests) {
      res.status(429).json({
        error: 'Rate limit exceeded. Please retry shortly.',
        code: 'RATE_LIMITED',
      });
      return;
    }
    entry.count += 1;
    next();
  };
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

  // Never log PHI, transcripts, audio, or credentials; log only route and code/requestId.
  const code = (err as { code?: string })?.code || 'INTERNAL_ERROR';
  console.error(`[API Error] method=${req.method} path=${req.path} code=${code} requestId=${requestId}`);

  res.status(500).json({
    error: 'Internal server error',
    code: 'INTERNAL_ERROR',
    requestId,
  });
}
