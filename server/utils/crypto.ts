import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import { SessionClaims, UserRole } from '../types/auth';

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      const v = obj[key];
      if (v !== undefined) {
        sorted[key] = sortKeysDeep(v);
      }
    }
    return sorted;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeysDeep(value));
}

export function computeSoapContentHash(soapPayload: unknown): string {
  return createHash('sha256').update(canonicalJson(soapPayload)).digest('hex');
}

export function hashIp(ip: string | undefined): string | null {
  if (!ip) return null;
  return createHash('sha256').update(ip).digest('hex').slice(0, 16);
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexKey] = parts;
  const expected = Buffer.from(hexKey, 'hex');
  const actual = scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const padLen = (4 - (input.length % 4)) % 4;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function signSessionToken(
  payload: { sub: string; clinicId: string; role: UserRole },
  secret: string,
  ttlSeconds = 60 * 60 * 8
): { token: string; claims: SessionClaims; expiresAt: string } {
  if (!secret) {
    throw new Error('AUTH_SECRET is required to sign tokens');
  }
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + ttlSeconds;
  const claims: SessionClaims = {
    sub: payload.sub,
    clinicId: payload.clinicId,
    role: payload.role,
    jti: randomUUID(),
    iat,
    exp,
  };
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const bodyB64 = base64UrlEncode(JSON.stringify(claims));
  const sig = createHmac('sha256', secret).update(`${headerB64}.${bodyB64}`).digest();
  const token = `${headerB64}.${bodyB64}.${base64UrlEncode(sig)}`;
  return { token, claims, expiresAt: new Date(exp * 1000).toISOString() };
}

export function verifySessionToken(token: string, secret: string): SessionClaims | null {
  if (!secret || !token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, bodyB64, sigB64] = parts;
  const expectedSig = createHmac('sha256', secret)
    .update(`${headerB64}.${bodyB64}`)
    .digest();
  const actualSigB64 = base64UrlEncode(expectedSig);
  const a = Buffer.from(sigB64);
  const b = Buffer.from(actualSigB64);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return null;
  }
  try {
    const claims = JSON.parse(base64UrlDecode(bodyB64)) as SessionClaims;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!claims.sub || !claims.clinicId || !claims.role || !claims.exp || claims.exp <= nowSec) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}
