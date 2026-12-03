import { ClinicalStore } from '../db/store';
import { HttpError } from '../middleware/security';
import { SessionClaims } from '../types/auth';
import { EncounterRecord, EncounterStatus } from '../types/clinical';
import { AuditService } from './auditService';

export class EncountersService {
  constructor(
    private readonly store: ClinicalStore,
    private readonly audit: AuditService
  ) {}

  async list(
    clinicId: string,
    filters?: { status?: EncounterStatus; patientId?: string }
  ): Promise<EncounterRecord[]> {
    return this.store.listEncounters(clinicId, filters);
  }

  async create(
    clinicId: string,
    input: {
      patientId: string;
      attendingDoctorId?: string;
      encounterType: string;
    },
    actor: SessionClaims,
    clientIp?: string
  ): Promise<EncounterRecord> {
    const patient = await this.store.getPatient(input.patientId);
    if (!patient || patient.clinicId !== clinicId) {
      throw new HttpError(404, 'Patient not found in this clinic', 'PATIENT_NOT_FOUND');
    }
    const encounter = await this.store.createEncounter({
      clinicId,
      patientId: input.patientId,
      createdBy: actor.sub,
      attendingDoctorId: input.attendingDoctorId ?? (actor.role === 'doctor' ? actor.sub : null),
      encounterType: input.encounterType,
    });
    await this.audit.log({
      clinicId,
      actorUserId: actor.sub,
      actorRole: actor.role,
      action: 'encounter.create',
      resourceType: 'encounter',
      resourceId: encounter.id,
      metadata: { encounterType: encounter.encounterType, status: encounter.status },
      clientIp,
    });
    return encounter;
  }

  async getAuthorizedEncounter(encounterId: string, actor: SessionClaims): Promise<EncounterRecord> {
    const encounter = await this.store.getEncounter(encounterId);
    if (!encounter) {
      throw new HttpError(404, 'Encounter not found', 'VALIDATION_ERROR');
    }
    if (actor.role !== 'super_admin' && encounter.clinicId !== actor.clinicId) {
      throw new HttpError(403, 'Cross-clinic encounter access is forbidden', 'FORBIDDEN');
    }
    if (actor.role === 'patient') {
      const patient = await this.store.getPatient(encounter.patientId);
      if (!patient || patient.userId !== actor.sub) {
        throw new HttpError(403, 'Patient cannot access another patient encounter', 'FORBIDDEN');
      }
    }
    return encounter;
  }

  async getDetail(encounterId: string, actor: SessionClaims, clientIp?: string) {
    const encounter = await this.getAuthorizedEncounter(encounterId, actor);
    const [patient, transcripts, versions] = await Promise.all([
      this.store.getPatient(encounter.patientId),
      this.store.listTranscripts(encounter.id),
      this.store.listNoteVersions(encounter.id),
    ]);

    const activeVersionId = encounter.currentVersionId || versions[0]?.id || null;
    const [evidenceSpans, safetyAlerts, billingSuggestions] = activeVersionId
      ? await Promise.all([
          this.store.getEvidenceSpans(activeVersionId),
          this.store.getSafetyAlerts(activeVersionId),
          this.store.getBillingSuggestions(activeVersionId),
        ])
      : [[], [], []];

    await this.audit.log({
      clinicId: encounter.clinicId,
      actorUserId: actor.sub,
      actorRole: actor.role,
      action: 'encounter.read',
      resourceType: 'encounter',
      resourceId: encounter.id,
      clientIp,
    });

    return {
      encounter,
      patient,
      transcripts,
      versions,
      evidenceSpans,
      safetyAlerts,
      billingSuggestions,
    };
  }

  async deleteEncounter(
    encounterId: string,
    actor: SessionClaims,
    clientIp?: string
  ): Promise<void> {
    const encounter = await this.getAuthorizedEncounter(encounterId, actor);
    const [versions, approvals, transcripts] = await Promise.all([
      this.store.listNoteVersions(encounter.id),
      this.store.listNoteApprovals(encounter.id),
      this.store.listTranscripts(encounter.id),
    ]);
    if (
      encounter.status === 'approved' ||
      encounter.status === 'rejected' ||
      approvals.length > 0 ||
      transcripts.length > 0 ||
      versions.some((v) => v.status === 'approved' || v.status === 'rejected')
    ) {
      throw new HttpError(
        409,
        'Cannot delete an encounter that has recorded transcripts, approvals, or adjudicated clinical notes.',
        'STALE_VERSION'
      );
    }

    const deleted = await this.store.deleteEncounter(encounter.id);
    if (!deleted) {
      throw new HttpError(404, 'Encounter not found', 'VALIDATION_ERROR');
    }

    await this.audit.log({
      clinicId: encounter.clinicId,
      actorUserId: actor.sub,
      actorRole: actor.role,
      action: 'encounter.deleted',
      resourceType: 'encounter',
      resourceId: encounter.id,
      metadata: { status: encounter.status },
      clientIp,
    });
  }
}
