import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AppConfig } from '../config';
import type { ClinicalRepository } from '../repositories/clinicalRepository';
import { toPublicUser, type AuthTokenPayload, type AuthenticatedContext } from '../types';
import { HttpError } from './errorHandler';

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      auth?: AuthenticatedContext;
    }
  }
}

export function hashPassword(password: string, saltHex?: string): string {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, expectedHex] = parts;
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (candidate.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(candidate, expected);
}

function base64UrlEncode(data: Buffer | string): string {
  return Buffer.from(data).toString('base64url');
}

function base64UrlDecode(segment: string): string {
  return Buffer.from(segment, 'base64url').toString('utf8');
}

export function issueAuthToken(payload: AuthTokenPayload, secret: string): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

export function verifyAuthToken(token: string, secret: string): AuthTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(base64UrlDecode(body)) as AuthTokenPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!decoded.sub || !decoded.clinicId || !decoded.role || !decoded.jti) return null;
    if (typeof decoded.exp !== 'number' || decoded.exp <= nowSec) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function createAuthMiddleware(config: AppConfig, repo: ClinicalRepository) {
  return async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
    try {
      const authHeader = req.header('authorization') || '';
      const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
      if (!match) {
        throw new HttpError(401, 'UNAUTHORIZED', 'Authentication bearer token is required.');
      }
      const token = match[1].trim();
      const claims = verifyAuthToken(token, config.authSecret);
      if (!claims) {
        throw new HttpError(401, 'INVALID_TOKEN', 'Authentication token is invalid or expired.');
      }
      if (await repo.isTokenRevoked(claims.jti)) {
        throw new HttpError(401, 'TOKEN_REVOKED', 'Session has been logged out.');
      }
      const user = await repo.findUserById(claims.sub);
      if (!user || !user.isActive) {
        throw new HttpError(401, 'USER_INACTIVE', 'User account is missing or inactive.');
      }
      req.auth = {
        user: toPublicUser(user),
        tokenId: claims.jti,
        expiresAt: new Date(claims.exp * 1000).toISOString(),
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}
