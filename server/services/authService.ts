import { ServerConfig } from '../config/env';
import { ClinicalStore } from '../db/store';
import { HttpError } from '../middleware/security';
import { PublicUserProfile, SessionClaims, UserRole } from '../types/auth';
import { hashPassword, signSessionToken, verifyPassword } from '../utils/crypto';
import { AuditService } from './auditService';

export class AuthService {
  constructor(
    private readonly config: ServerConfig,
    private readonly store: ClinicalStore,
    private readonly audit: AuditService
  ) {}

  async login(
    email: string,
    password: string,
    clientIp?: string
  ): Promise<{ token: string; expiresAt: string; user: PublicUserProfile }> {
    const user = await this.store.findUserByEmail(email);
    if (!user || !user.isActive || !verifyPassword(password, user.passwordHash)) {
      throw new HttpError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
    }

    const { token, expiresAt } = signSessionToken(
      { sub: user.id, clinicId: user.clinicId, role: user.role },
      this.config.authSecret
    );

    const profile: PublicUserProfile = {
      id: user.id,
      clinicId: user.clinicId,
      email: user.email,
      role: user.role,
      fullName: user.fullName,
      credentials: user.credentials,
      isActive: user.isActive,
    };

    await this.audit.log({
      clinicId: user.clinicId,
      actorUserId: user.id,
      actorRole: user.role,
      action: 'auth.login',
      resourceType: 'user',
      resourceId: user.id,
      clientIp,
    });

    return { token, expiresAt, user: profile };
  }

  async logout(claims: SessionClaims, clientIp?: string): Promise<void> {
    await this.store.revokeToken(claims.jti, new Date(claims.exp * 1000).toISOString());
    await this.audit.log({
      clinicId: claims.clinicId,
      actorUserId: claims.sub,
      actorRole: claims.role,
      action: 'auth.logout',
      resourceType: 'session',
      resourceId: claims.jti,
      clientIp,
    });
  }

  async getMe(userId: string): Promise<PublicUserProfile> {
    const user = await this.store.findUserById(userId);
    if (!user || !user.isActive) {
      throw new HttpError(404, 'User not found', 'NOT_FOUND');
    }
    return {
      id: user.id,
      clinicId: user.clinicId,
      email: user.email,
      role: user.role,
      fullName: user.fullName,
      credentials: user.credentials,
      isActive: user.isActive,
    };
  }

  async createClinicUser(
    clinicId: string,
    input: {
      email: string;
      password: string;
      role: UserRole;
      fullName: string;
      credentials?: string;
    },
    actor: SessionClaims,
    clientIp?: string
  ): Promise<PublicUserProfile> {
    if (input.role === 'super_admin' && actor.role !== 'super_admin') {
      throw new HttpError(403, 'Only Super Admin can provision Super Admin users', 'FORBIDDEN');
    }
    const created = await this.store.createUser({
      clinicId,
      email: input.email,
      passwordHash: hashPassword(input.password),
      role: input.role,
      fullName: input.fullName,
      credentials: input.credentials ?? null,
    });
    await this.audit.log({
      clinicId,
      actorUserId: actor.sub,
      actorRole: actor.role,
      action: 'user.create',
      resourceType: 'user',
      resourceId: created.id,
      metadata: { assignedRole: created.role },
      clientIp,
    });
    return created;
  }
}
