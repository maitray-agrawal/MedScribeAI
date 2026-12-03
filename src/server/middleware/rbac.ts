import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '../types';
import { HttpError } from './errorHandler';

export function requireRoles(...allowed: UserRole[]) {
  return function roleGuard(req: Request, _res: Response, next: NextFunction): void {
    const auth = req.auth;
    if (!auth) {
      next(new HttpError(401, 'UNAUTHORIZED', 'Authentication is required.'));
      return;
    }
    if (!allowed.includes(auth.user.role)) {
      next(
        new HttpError(
          403,
          'FORBIDDEN_ROLE',
          `Role '${auth.user.role}' is not authorized for this action.`
        )
      );
      return;
    }
    next();
  };
}

export function assertClinicAccess(req: Request, targetClinicId: string): void {
  const auth = req.auth;
  if (!auth) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Authentication is required.');
  }
  if (auth.user.role === 'super_admin') {
    return;
  }
  if (auth.user.clinicId !== targetClinicId) {
    throw new HttpError(403, 'FORBIDDEN_TENANT', 'Access denied across clinic boundaries.');
  }
}

export function requireClinicParamAccess(paramName = 'clinicId') {
  return function clinicTenantGuard(req: Request, _res: Response, next: NextFunction): void {
    try {
      const targetClinicId = String(req.params[paramName] || '');
      if (!targetClinicId) {
        throw new HttpError(400, 'MISSING_CLINIC_ID', 'Clinic identifier is required.');
      }
      assertClinicAccess(req, targetClinicId);
      next();
    } catch (err) {
      next(err);
    }
  };
}
