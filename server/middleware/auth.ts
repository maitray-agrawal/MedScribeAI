import type { NextFunction, Response } from 'express';
import { ServerConfig } from '../config/env';
import { ClinicalStore } from '../db/store';
import { SessionClaims, UserRole } from '../types/auth';
import { verifySessionToken } from '../utils/crypto';
import { HttpError, RequestWithMeta } from './security';

export interface AuthenticatedRequest extends RequestWithMeta {
  auth?: SessionClaims;
}

export function createAuthMiddleware(config: ServerConfig, store: ClinicalStore) {
  const requireAuth = async (
    req: AuthenticatedRequest,
    _res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const header = req.header('authorization') || '';
      if (!header.toLowerCase().startsWith('bearer ')) {
        throw new HttpError(401, 'Authentication required', 'UNAUTHORIZED');
      }
      const token = header.slice(7).trim();
      const claims = verifySessionToken(token, config.authSecret);
      if (!claims) {
        throw new HttpError(401, 'Invalid or expired token', 'INVALID_TOKEN');
      }
      const revoked = await store.isTokenRevoked(claims.jti);
      if (revoked) {
        throw new HttpError(401, 'Token has been revoked', 'TOKEN_REVOKED');
      }
      const user = await store.findUserById(claims.sub);
      if (!user || !user.isActive) {
        throw new HttpError(401, 'User account is inactive or missing', 'USER_INACTIVE');
      }
      req.auth = claims;
      next();
    } catch (err) {
      next(err);
    }
  };

  const requireRole = (...allowedRoles: UserRole[]) => {
    const allowed = new Set<UserRole>(allowedRoles);
    return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
      if (!req.auth) {
        next(new HttpError(401, 'Authentication required', 'UNAUTHORIZED'));
        return;
      }
      if (!allowed.has(req.auth.role)) {
        next(new HttpError(403, 'Insufficient permissions for this action', 'FORBIDDEN'));
        return;
      }
      next();
    };
  };

  const assertClinicAccess = (req: AuthenticatedRequest, targetClinicId: string): void => {
    if (!req.auth) {
      throw new HttpError(401, 'Authentication required', 'UNAUTHORIZED');
    }
    if (req.auth.role === 'super_admin') return;
    if (req.auth.clinicId !== targetClinicId) {
      throw new HttpError(403, 'Cross-clinic access is forbidden', 'TENANT_FORBIDDEN');
    }
  };

  return { requireAuth, requireRole, assertClinicAccess };
}
