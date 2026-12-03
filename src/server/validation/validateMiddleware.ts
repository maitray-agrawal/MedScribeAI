import type { NextFunction, Request, Response } from 'express';
import { HttpError } from '../middleware/errorHandler';
import { validateSchema, type Schema } from './schemas';

export function validateBody<T>(schema: Schema<T>) {
  return function bodyValidator(req: Request, _res: Response, next: NextFunction): void {
    const result = validateSchema(schema, req.body);
    if (result.success === false) {
      const failure = result as { success: false; errors: import('./schemas').ValidationIssue[] };
      next(new HttpError(400, 'VALIDATION_ERROR', 'Request body failed schema validation.', failure.errors));
      return;
    }
    req.body = result.data;
    next();
  };
}
