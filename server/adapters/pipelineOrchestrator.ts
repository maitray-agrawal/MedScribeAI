import { PatientContextInput } from '../adapters/types';
import { ClinicalStore } from '../db/store';
import { HttpError } from '../middleware/security';
import { AuditService } from '../services/auditService';
import { ExtractionService } from '../services/extractionService';
import { SoapDraftingService } from '../services/soapDraftingService';
import { VerificationService } from '../services/verificationService';
import { SessionClaims } from '../types/auth';
import { computeSoapContentHash } from '../utils/crypto';

export class PipelineOrchestrator {
  constructor(
    private readonly store: ClinicalStore,
    private readonly extraction: ExtractionService,
    private readonly soapDrafting: SoapDraftingService,
    private readonly verification: VerificationService,
    private readonly audit: AuditService
  ) {}

  async generateEncounterDraft(
    encounterId: string,
    input: { transcriptId?: string; provider?: 'gemini' | 'qwen' | 'auto' },
    actor: SessionClaims,
    clientIp?: string
  ) {
    const encounter = await this.store.getEncounter(encounterId);
    if (!encounter) throw new HttpError(404, 'Encounter not found', 'NOT_FOUND');
    if (actor.role !== 'super_admin' && encounter.clinicId !== actor.clinicId) {
      throw new HttpError(403, 'Cross-clinic access forbidden', 'TENANT_FORBIDDEN');
    }

    const transcripts = await this.store.listTranscripts(encounter.id);
    const transcript = input.transcriptId
      ? transcripts.find((t) => t.id === input.transcriptId)
      : transcripts[0];

    if (!transcript) {
      throw new HttpError(409, 'No transcript recorded for encounter; submit transcript first', 'TRANSCRIPT_REQUIRED');
    }

    const patient = await this.store.getPatient(encounter.patientId);
    const clinic = await this.store.getClinic(encounter.clinicId);
    const patientContext: PatientContextInput = {
      name: patient?.fullName,
      age: patient?.dobOrAge,
      sex: patient?.sex ?? undefined,
      medicalHistory: patient?.medicalHistory ?? undefined,
      currentMedications: patient?.currentMedications ?? undefined,
      knownAllergies: patient?.knownAllergies ?? undefined,
      encounterType: encounter.encounterType,
      clinicLocation: clinic?.name,
    };

    const activeText = transcript.postprocessedText || transcript.rawText;

    // 1. Clinical IE -> Concept Normalization (candidates only)
    const { entities, candidates } = await this.extraction.extractAndNormalize({
      encounterId: encounter.id,
      transcriptText: activeText,
      languageCode: transcript.languageCode,
    });

    // 2. SOAP Draft Generation (Qwen candidate or Gemini)
    const draft = await this.soapDrafting.generateDraft({
      encounterId: encounter.id,
      patientContext,
      transcriptText: activeText,
      entities,
      candidates,
      preferredProvider: input.provider,
    });

    // 3. Deterministic Evidence Gate + Secondary Faithfulness Verifier + Drug Safety
    const verified = await this.verification.verifyDraft({
      encounterId: encounter.id,
      transcriptId: transcript.id,
      transcriptText: activeText,
      soapNote: draft.soapNote,
      patientContext,
    });

    const contentSha256 = computeSoapContentHash(draft.soapNote);
    const versions = await this.store.listNoteVersions(encounter.id);
    const parentVersionId = versions[0]?.id ?? null;

    // Express is the sole DB writer of versions, spans, alerts, billing, and audit logs
    const saved = await this.store.createDraftVersion({
      encounterId: encounter.id,
      transcriptId: transcript.id,
      soapPayload: draft.soapNote,
      contentSha256,
      createdBy: actor.sub,
      parentVersionId,
      evidenceSpans: verified.evidenceSpans,
      safetyAlerts: verified.safetyAlerts,
      billingSuggestions: draft.billingSuggestions,
    });

    await this.audit.log({
      clinicId: encounter.clinicId,
      actorUserId: actor.sub,
      actorRole: actor.role,
      action: 'note.draft_generated',
      resourceType: 'soap_note_version',
      resourceId: saved.version.id,
      metadata: {
        encounterId: encounter.id,
        versionNumber: saved.version.versionNumber,
        modelId: draft.modelId,
        gatePassed: verified.verificationSummary.gatePassed,
        supportedCount: verified.verificationSummary.supportedCount,
        unknownCount: verified.verificationSummary.unknownCount,
        contradictedCount: verified.verificationSummary.contradictedCount,
      },
      clientIp,
    });

    return {
      version: saved.version,
      evidenceSpans: saved.evidenceSpans,
      safetyAlerts: saved.safetyAlerts,
      billingSuggestions: saved.billingSuggestions,
      verificationSummary: verified.verificationSummary,
      verifyBeforeBilling: true as const,
    };
  }
}
