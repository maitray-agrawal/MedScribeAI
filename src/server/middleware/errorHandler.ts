import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { ValidationIssue } from '../validation/schemas';

export class HttpError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly publicMessage: string;
  public readonly validationErrors?: ValidationIssue[];

  constructor(
    statusCode: number,
    code: string,
    publicMessage: string,
    validationErrors?: ValidationIssue[]
  ) {
    super(publicMessage);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = code;
    this.publicMessage = publicMessage;
    this.validationErrors = validationErrors;
  }
}

export class ImmutableNoteVersionError extends HttpError {
  constructor(message = 'Approved SOAP note versions are immutable and cannot be modified or deleted.') {
    super(409, 'APPROVED_VERSION_IMMUTABLE', message);
    this.name = 'ImmutableNoteVersionError';
  }
}

export class FhirExportNotApprovedError extends HttpError {
  constructor(message = 'Only doctor-approved SOAP note versions can be exported to HL7 FHIR R4.') {
    super(409, 'NOTE_VERSION_NOT_APPROVED', message);
    this.name = 'FhirExportNotApprovedError';
  }
}

export function getRequestId(req: Request): string {
  return req.requestId || 'unknown-request';
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incomingId = req.header('x-request-id');
  const isSafeHeader =
    typeof incomingId === 'string' && /^[a-zA-Z0-9_-]{6,64}$/.test(incomingId.trim());
  const requestId = isSafeHeader ? incomingId!.trim() : crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    error: 'Requested API route was not found.',
    code: 'NOT_FOUND',
    requestId: getRequestId(req),
  });
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const requestId = getRequestId(req);

  if (err instanceof HttpError) {
    res.status(err.statusCode).json({
      error: err.publicMessage,
      code: err.code,
      requestId,
      ...(err.validationErrors ? { validationErrors: err.validationErrors } : {}),
    });
    return;
  }

  // Handle malformed JSON payloads from express.json() cleanly as 400
  if (
    typeof err === 'object' &&
    err !== null &&
    'type' in err &&
    (err as { type?: string }).type === 'entity.parse.failed'
  ) {
    res.status(400).json({
      error: 'Malformed JSON request body.',
      code: 'INVALID_JSON',
      requestId,
    });
    return;
  }

  // Log full internal error server-side only; never expose err.stack or raw err.message to HTTP clients
  console.error(`[error][requestId=${requestId}]`, err);

  res.status(500).json({
    error: 'An unexpected internal server error occurred.',
    code: 'INTERNAL_SERVER_ERROR',
    requestId,
  });
}
