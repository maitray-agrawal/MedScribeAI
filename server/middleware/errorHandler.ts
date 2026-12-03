import type { NextFunction, Response } from 'express';
import { logError, RequestWithMeta } from '../utils/logger';

export type StandardErrorCode =
  | 'NOT_APPROVED'
  | 'STALE_VERSION'
  | 'QUOTE_MISMATCH'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'VALIDATION_ERROR'
  | 'MODEL_UNAVAILABLE'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMITED';

export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: StandardErrorCode | string;

  constructor(
    statusCode: number,
    message: string,
    code: StandardErrorCode | string = 'VALIDATION_ERROR'
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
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

  const errObj = err as { status?: number; type?: string; code?: string };
  if (errObj?.type === 'entity.too.large' || errObj?.status === 413) {
    res.status(413).json({
      error: 'Request payload exceeds allowed size limit.',
      code: 'PAYLOAD_TOO_LARGE',
      requestId,
    });
    return;
  }

  if (
    errObj?.type === 'entity.parse.failed' ||
    (err instanceof SyntaxError && errObj?.status === 400)
  ) {
    res.status(400).json({
      error: 'Malformed JSON request body.',
      code: 'VALIDATION_ERROR',
      requestId,
    });
    return;
  }

  // Never log PHI, transcripts, audio, or err.message/stack traces to clients
  const code = errObj?.code || 'MODEL_UNAVAILABLE';
  logError('unhandled_api_error', {
    requestId: requestId || null,
    method: req.method,
    path: req.path,
    code,
  });

  res.status(500).json({
    error: 'Internal server error',
    code: 'MODEL_UNAVAILABLE',
    requestId,
  });
}
