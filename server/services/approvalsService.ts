import { ConflictError } from '../db/memoryStore';
import { ClinicalStore } from '../db/store';
import { HttpError } from '../middleware/security';
import { SessionClaims } from '../types/auth';
import {
  BillingSuggestionRecord,
  NoteApprovalRecord,
  SOAPNotePayload,
  SOAPNoteVersionRecord,
} from '../types/clinical';
import { computeSoapContentHash } from '../utils/crypto';
import { AuditService } from './auditService';

export class ApprovalsService {
  constructor(
    private readonly store: ClinicalStore,
    private readonly audit: AuditService
  ) {}

  private async getAuthorizedEncounter(encounterId: string, actor: SessionClaims) {
    const encounter = await this.store.getEncounter(encounterId);
    if (!encounter) throw new HttpError(404, 'Encounter not found', 'VALIDATION_ERROR');
    if (actor.role !== 'super_admin' && encounter.clinicId !== actor.clinicId) {
      throw new HttpError(403, 'Cross-clinic access forbidden', 'FORBIDDEN');
    }
    if (actor.role === 'patient') {
      const patient = await this.store.getPatient(encounter.patientId);
      if (!patient || patient.userId !== actor.sub) {
        throw new HttpError(403, 'Patient cannot access another patient record', 'FORBIDDEN');
      }
    }
    return encounter;
  }

  async listVersions(encounterId: string, actor: SessionClaims): Promise<SOAPNoteVersionRecord[]> {
    await this.getAuthorizedEncounter(encounterId, actor);
    return this.store.listNoteVersions(encounterId);
  }

  async listApprovals(encounterId: string, actor: SessionClaims): Promise<NoteApprovalRecord[]> {
    await this.getAuthorizedEncounter(encounterId, actor);
    return this.store.listNoteApprovals(encounterId);
  }

  /**
   * PATCH an existing unapproved (draft or in_review) version.
   * Strictly FAILS with 409 STALE_VERSION if the target/latest version is APPROVED or REJECTED.
   */
  async patchDraftVersion(
    encounterId: string,
    targetVersionId: string | null,
    input: {
      soapNote: SOAPNotePayload;
      expectedContentHash?: string;
      billingSuggestions?: Array<{
        codeSystem: 'ICD-10' | 'CPT';
        code: string;
        description: string;
        confidence?: string;
        rationale?: string;
        isConfirmedByDoctor: boolean;
      }>;
      acknowledgedAlertIds?: string[];
    },
    actor: SessionClaims,
    clientIp?: string
  ): Promise<SOAPNoteVersionRecord> {
    const encounter = await this.getAuthorizedEncounter(encounterId, actor);
    const versions = await this.store.listNoteVersions(encounterId);
    const target = targetVersionId
      ? versions.find((v) => v.id === targetVersionId)
      : versions[0];

    if (!target) {
      throw new HttpError(404, 'Note version not found for encounter', 'STALE_VERSION');
    }
    if (target.status === 'approved') {
      throw new HttpError(
        409,
        'Cannot PATCH an APPROVED note version; create a new DRAFT revision instead.',
        'STALE_VERSION'
      );
    }
    if (target.status !== 'draft' && target.status !== 'in_review') {
      throw new HttpError(
        409,
        `Cannot PATCH note version in status '${target.status}'.`,
        'STALE_VERSION'
      );
    }

    const contentSha256 = computeSoapContentHash(input.soapNote);
    const billingMapped:
      | Array<Omit<BillingSuggestionRecord, 'id' | 'soapVersionId' | 'createdAt'>>
      | undefined = input.billingSuggestions?.map((b) => ({
      codeSystem: b.codeSystem,
      code: b.code,
      description: b.description,
      confidence: b.confidence ?? null,
      rationale: b.rationale ?? null,
      isConfirmedByDoctor: Boolean(b.isConfirmedByDoctor),
      verifyBeforeBilling: true,
    }));

    try {
      const updated = await this.store.updateDraftVersion(target.id, {
        soapPayload: input.soapNote,
        contentSha256,
        expectedContentSha256: input.expectedContentHash,
        billingSuggestions: billingMapped,
        acknowledgedAlertIds: input.acknowledgedAlertIds,
        acknowledgedBy: actor.sub,
      });

      await this.audit.log({
        clinicId: encounter.clinicId,
        actorUserId: actor.sub,
        actorRole: actor.role,
        action: 'note.draft_patched',
        resourceType: 'soap_note_version',
        resourceId: updated.id,
        metadata: {
          encounterId,
          versionNumber: updated.versionNumber,
          contentSha256: updated.contentSha256,
        },
        clientIp,
      });

      return updated;
    } catch (err) {
      if (err instanceof ConflictError) {
        throw new HttpError(409, err.message, 'STALE_VERSION');
      }
      throw err;
    }
  }

  /**
   * Editing an existing (including APPROVED or REJECTED) version creates a new DRAFT version
   * without mutating the source version.
   */
  async createNewDraftFromVersion(
    encounterId: string,
    sourceVersionId: string,
    input: {
      soapNote: SOAPNotePayload;
      billingSuggestions?: Array<{
        codeSystem: 'ICD-10' | 'CPT';
        code: string;
        description: string;
        confidence?: string;
        rationale?: string;
        isConfirmedByDoctor: boolean;
      }>;
    },
    actor: SessionClaims,
    clientIp?: string
  ): Promise<SOAPNoteVersionRecord> {
    const encounter = await this.getAuthorizedEncounter(encounterId, actor);
    const source = await this.store.getNoteVersion(sourceVersionId);
    if (!source || source.encounterId !== encounterId) {
      throw new HttpError(404, 'Source note version not found', 'STALE_VERSION');
    }

    const contentSha256 = computeSoapContentHash(input.soapNote);
    const [existingSpans, existingAlerts, existingBilling] = await Promise.all([
      this.store.getEvidenceSpans(source.id),
      this.store.getSafetyAlerts(source.id),
      this.store.getBillingSuggestions(source.id),
    ]);

    const billingMapped =
      input.billingSuggestions?.map((b) => ({
        codeSystem: b.codeSystem,
        code: b.code,
        description: b.description,
        confidence: b.confidence ?? null,
        rationale: b.rationale ?? null,
        isConfirmedByDoctor: Boolean(b.isConfirmedByDoctor),
        verifyBeforeBilling: true as const,
      })) ||
      existingBilling.map((b) => ({
        codeSystem: b.codeSystem,
        code: b.code,
        description: b.description,
        confidence: b.confidence,
        rationale: b.rationale,
        isConfirmedByDoctor: b.isConfirmedByDoctor,
        verifyBeforeBilling: true as const,
      }));

    const spawned = await this.store.createDraftVersion({
      encounterId,
      transcriptId: source.transcriptId,
      soapPayload: input.soapNote,
      contentSha256,
      createdBy: actor.sub,
      parentVersionId: source.id,
      evidenceSpans: existingSpans.map((s) => ({
        transcriptId: s.transcriptId,
        section: s.section,
        claimPath: s.claimPath,
        claimText: s.claimText,
        sourceQuote: s.sourceQuote,
        startOffset: s.startOffset,
        endOffset: s.endOffset,
        epistemicStatus: s.epistemicStatus,
        temporality: s.temporality,
        provenance: 'clinician_entered',
        verificationStatus: s.verificationStatus,
      })),
      safetyAlerts: existingAlerts.map((a) => ({
        alertType: a.alertType,
        severity: a.severity,
        message: a.message,
        source: a.source,
        acknowledgedBy: a.acknowledgedBy,
        acknowledgedAt: a.acknowledgedAt,
      })),
      billingSuggestions: billingMapped,
    });

    await this.audit.log({
      clinicId: encounter.clinicId,
      actorUserId: actor.sub,
      actorRole: actor.role,
      action: 'note.revision_draft_created',
      resourceType: 'soap_note_version',
      resourceId: spawned.version.id,
      metadata: {
        encounterId,
        parentVersionId: source.id,
        versionNumber: spawned.version.versionNumber,
        contentSha256,
      },
      clientIp,
    });

    return spawned.version;
  }

  async submitForReview(
    encounterId: string,
    versionId: string,
    actor: SessionClaims,
    clientIp?: string
  ): Promise<SOAPNoteVersionRecord> {
    const encounter = await this.getAuthorizedEncounter(encounterId, actor);
    try {
      const updated = await this.store.submitForReview({ encounterId, versionId });
      await this.audit.log({
        clinicId: encounter.clinicId,
        actorUserId: actor.sub,
        actorRole: actor.role,
        action: 'note.submitted_for_review',
        resourceType: 'soap_note_version',
        resourceId: updated.id,
        metadata: { encounterId, versionNumber: updated.versionNumber },
        clientIp,
      });
      return updated;
    } catch (err) {
      if (err instanceof ConflictError) {
        throw new HttpError(409, err.message, 'STALE_VERSION');
      }
      throw err;
    }
  }

  async approveVersion(
    encounterId: string,
    input: { noteVersionId: string; contentHash: string; attestationNote?: string },
    actor: SessionClaims,
    clientIp?: string
  ): Promise<SOAPNoteVersionRecord> {
    if (actor.role !== 'doctor') {
      throw new HttpError(403, 'Only a licensed Doctor can approve clinical notes', 'FORBIDDEN');
    }
    const encounter = await this.getAuthorizedEncounter(encounterId, actor);

    try {
      const approved = await this.store.approveVersion({
        encounterId,
        versionId: input.noteVersionId,
        expectedContentSha256: input.contentHash,
        approvedBy: actor.sub,
        attestationNote: input.attestationNote ?? null,
      });

      await this.audit.log({
        clinicId: encounter.clinicId,
        actorUserId: actor.sub,
        actorRole: actor.role,
        action: 'note.approved',
        resourceType: 'soap_note_version',
        resourceId: approved.id,
        metadata: {
          encounterId,
          versionNumber: approved.versionNumber,
          contentSha256: approved.contentSha256,
        },
        clientIp,
      });

      return approved;
    } catch (err) {
      if (err instanceof ConflictError) {
        const status = err.code === 'NOT_FOUND' ? 404 : 409;
        const stdCode = err.code === 'NOT_FOUND' ? 'VALIDATION_ERROR' : 'STALE_VERSION';
        throw new HttpError(status, err.message, stdCode);
      }
      throw err;
    }
  }

  async rejectVersion(
    encounterId: string,
    input: { noteVersionId: string; contentHash: string; reason: string },
    actor: SessionClaims,
    clientIp?: string
  ): Promise<SOAPNoteVersionRecord> {
    if (actor.role !== 'doctor') {
      throw new HttpError(403, 'Only a licensed Doctor can reject clinical notes', 'FORBIDDEN');
    }
    const encounter = await this.getAuthorizedEncounter(encounterId, actor);

    try {
      const rejected = await this.store.rejectVersion({
        encounterId,
        versionId: input.noteVersionId,
        expectedContentSha256: input.contentHash,
        rejectedBy: actor.sub,
        reason: input.reason,
      });

      await this.audit.log({
        clinicId: encounter.clinicId,
        actorUserId: actor.sub,
        actorRole: actor.role,
        action: 'note.rejected',
        resourceType: 'soap_note_version',
        resourceId: rejected.id,
        metadata: {
          encounterId,
          versionNumber: rejected.versionNumber,
          contentSha256: rejected.contentSha256,
        },
        clientIp,
      });

      return rejected;
    } catch (err) {
      if (err instanceof ConflictError) {
        const status = err.code === 'NOT_FOUND' ? 404 : 409;
        const stdCode = err.code === 'NOT_FOUND' ? 'VALIDATION_ERROR' : 'STALE_VERSION';
        throw new HttpError(status, err.message, stdCode);
      }
      throw err;
    }
  }
}
