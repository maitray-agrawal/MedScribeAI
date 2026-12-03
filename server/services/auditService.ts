import { ClinicalStore } from '../db/store';
import { AuditLogRecord } from '../types/clinical';
import { hashIp } from '../utils/crypto';

const FORBIDDEN_PHI_KEYS = new Set([
  'transcript',
  'rawtext',
  'postprocessedtext',
  'audiobase64',
  'password',
  'passwordhash',
  'token',
  'secret',
  'soappayload',
  'patientinfo',
  'fullname',
  'medicalhistory',
  'knownallergies',
  'currentmedications',
]);

export function sanitizeAuditMetadata(
  input: Record<string, unknown> = {}
): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (FORBIDDEN_PHI_KEYS.has(key.toLowerCase())) {
      clean[key] = '[REDACTED]';
      continue;
    }
    if (typeof value === 'string' && value.length > 256) {
      clean[key] = `${value.slice(0, 64)}...[TRUNCATED]`;
      continue;
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      clean[key] = sanitizeAuditMetadata(value as Record<string, unknown>);
      continue;
    }
    clean[key] = value;
  }
  return clean;
}

export class AuditService {
  constructor(private readonly store: ClinicalStore) {}

  async log(input: {
    clinicId: string;
    actorUserId?: string | null;
    actorRole?: string | null;
    action: string;
    resourceType: string;
    resourceId: string;
    metadata?: Record<string, unknown>;
    clientIp?: string;
  }): Promise<AuditLogRecord> {
    return this.store.appendAuditLog({
      clinicId: input.clinicId,
      actorUserId: input.actorUserId ?? null,
      actorRole: input.actorRole ?? null,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      metadataJson: sanitizeAuditMetadata(input.metadata || {}),
      ipHash: hashIp(input.clientIp),
    });
  }

  async list(clinicId: string, limit = 50, offset = 0) {
    const safeLimit = Math.min(Math.max(1, limit), 200);
    const safeOffset = Math.max(0, offset);
    return this.store.listAuditLogs(clinicId, safeLimit, safeOffset);
  }
}
