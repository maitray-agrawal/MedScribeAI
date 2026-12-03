import { ZodType } from 'zod';
import { HttpError } from '../middleware/security';

export function parseBody<T>(schema: ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    const message = firstIssue
      ? `${firstIssue.path.join('.') || 'body'}: ${firstIssue.message}`
      : 'Invalid request payload';
    throw new HttpError(400, message, 'VALIDATION_ERROR');
  }
  return result.data;
}
