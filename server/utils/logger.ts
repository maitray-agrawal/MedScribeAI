import type { NextFunction, Request, Response } from 'express';

export interface RequestWithMeta extends Request {
  requestId?: string;
}

const REDACTED_KEYS = new Set([
  'transcript',
  'rawtext',
  'audiobase64',
  'body',
  'patientinfo',
  'password',
  'authorization',
  'token',
  'apikey',
  'gemini_api_key',
  'secret',
  'soappayload',
]);

export function sanitizeLogFields(fields: Record<string, unknown>): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (REDACTED_KEYS.has(k.toLowerCase())) {
      safe[k] = '[REDACTED]';
    } else {
      safe[k] = v;
    }
  }
  return safe;
}

export function logInfo(event: string, fields: Record<string, unknown> = {}): void {
  console.info(
    JSON.stringify({
      level: 'info',
      event,
      ...sanitizeLogFields(fields),
    })
  );
}

export function logError(event: string, fields: Record<string, unknown> = {}): void {
  console.error(
    JSON.stringify({
      level: 'error',
      event,
      ...sanitizeLogFields(fields),
    })
  );
}

/**
 * Structured JSON HTTP request logger that NEVER logs request bodies,
 * transcripts, audioBase64, PHI, or credentials.
 */
export function structuredRequestLogger(
  req: RequestWithMeta,
  res: Response,
  next: NextFunction
): void {
  const startNs = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Number((process.hrtime.bigint() - startNs) / 1_000_000n);
    const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
    console.info(
      JSON.stringify({
        level,
        event: 'http_request',
        requestId: req.requestId || null,
        method: req.method,
        path: req.path,
        statusCode: res.statusCode,
        durationMs,
      })
    );
  });
  next();
}
