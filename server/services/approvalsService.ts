import { ConflictError } from '../db/memoryStore';
import { ClinicalStore } from '../db/store';
import { HttpError } from '../middleware/security';
import { SessionClaims } from '../types/auth';
import {
  BillingSuggestionRecord,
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

  async listVersions(encounterId: string, actor: SessionClaims): Promise<SOAPNoteVersionRecord[]> {
    const encounter = await this.store.getEncounter(encounterId);
    if (!encounter) throw new HttpError(404, 'Encounter not found', 'NOT_FOUND');
    if (actor.role !== 'super_admin' && encounter.clinicId !== actor.clinicId) {
      throw new HttpError(403, 'Cross-clinic access forbidden', 'TENANT_FORBIDDEN');
    }
    return this.store.listNoteVersions(encounterId);
  }

  async editDraft(
    encounterId: string,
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
      acknowledgedAlertIds?: string[];
    },
    actor: SessionClaims,
    clientIp?: string
  ): Promise<SOAPNoteVersionRecord> {
    const encounter = await this.store.getEncounter(encounterId);
    if (!encounter) throw new HttpError(404, 'Encounter not found', 'NOT_FOUND');
    if (actor.role !== 'super_admin' && encounter.clinicId !== actor.clinicId) {
      throw new HttpError(403, 'Cross-clinic access forbidden', 'TENANT_FORBIDDEN');
    }

    const versions = await this.store.listNoteVersions(encounterId);
    const latest = versions[0];
    if (!latest) {
      throw new HttpError(409, 'No note version exists yet; generate a draft first', 'NO_DRAFT');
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

    // If latest version is already approved, post-approval edits MUST spawn a new draft version
    if (latest.status === 'approved') {
      const existingSpans = await this.store.getEvidenceSpans(latest.id);
      const existingAlerts = await this.store.getSafetyAlerts(latest.id);
      const existingBilling =
        billingMapped ||
        (await this.store.getBillingSuggestions(latest.id)).map((b) => ({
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
        transcriptId: latest.transcriptId,
        soapPayload: input.soapNote,
        contentSha256,
        createdBy: actor.sub,
        parentVersionId: latest.id,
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
        billingSuggestions: existingBilling,
      });

      await this.audit.log({
        clinicId: encounter.clinicId,
        actorUserId: actor.sub,
        actorRole: actor.role,
        action: 'note.post_approval_draft_spawned',
        resourceType: 'soap_note_version',
        resourceId: spawned.version.id,
        metadata: {
          encounterId,
          parentVersionId: latest.id,
          versionNumber: spawned.version.versionNumber,
          contentSha256,
        },
        clientIp,
      });

      return spawned.version;
    }

    if (latest.status !== 'draft') {
      throw new HttpError(409, 'Latest version is not an editable draft', 'VERSION_NOT_DRAFT');
    }

    const updated = await this.store.updateDraftVersion(latest.id, {
      soapPayload: input.soapNote,
      contentSha256,
      billingSuggestions: billingMapped,
      acknowledgedAlertIds: input.acknowledgedAlertIds,
      acknowledgedBy: actor.sub,
    });

    await this.store.updateEncounterStatus(encounterId, 'in_review', updated.id);

    await this.audit.log({
      clinicId: encounter.clinicId,
      actorUserId: actor.sub,
      actorRole: actor.role,
      action: 'note.draft_edited',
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
    const encounter = await this.store.getEncounter(encounterId);
    if (!encounter) throw new HttpError(404, 'Encounter not found', 'VALIDATION_ERROR');
    if (encounter.clinicId !== actor.clinicId) {
      throw new HttpError(403, 'Cross-clinic approval is forbidden', 'FORBIDDEN');
    }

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
}
