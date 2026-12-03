import {
  buildClinicalPrompt,
  GeminiSOAPGeneratorAdapter,
} from '../adapters/geminiSoapAdapter';
import { PatientContextInput } from '../adapters/types';
import { ClinicalStore } from '../db/store';
import { HttpError } from '../middleware/security';
import { SessionClaims } from '../types/auth';
import {
  EvidenceSpanRecord,
  SafetyAlertRecord,
  V1SOAPDraftSchema,
} from '../types/clinical';
import { computeSoapContentHash } from '../utils/crypto';
import { AuditService } from './auditService';
import {
  runDeterministicEvidenceGate,
  v1DraftToStoragePayload,
} from './evidenceGate';
import { runDeterministicSafetyEngine } from './verificationService';

export interface V1DraftGeneratorPort {
  generateV1GroundedDraft(input: {
    patientContext: PatientContextInput;
    transcriptText: string;
    transcriptVersionId: string;
  }): Promise<{
    soapDraft: unknown;
    facts: unknown[];
    modelId: string;
    promptVersion: string;
    latencyMs: number;
  }>;
}

export class V1DraftService {
  constructor(
    private readonly store: ClinicalStore,
    private readonly draftGenerator: V1DraftGeneratorPort | GeminiSOAPGeneratorAdapter,
    private readonly audit: AuditService
  ) {}

  buildIsolatedPrompt(patientContext: PatientContextInput, transcriptText: string): string {
    return buildClinicalPrompt(patientContext, transcriptText);
  }

  async createGroundedDraft(
    encounterId: string,
    input: {
      transcriptVersionId?: string;
      soapDraft?: unknown;
      facts?: unknown[];
    },
    actor: SessionClaims,
    clientIp?: string
  ) {
    const encounter = await this.store.getEncounter(encounterId);
    if (!encounter) {
      throw new HttpError(404, 'Encounter not found', 'VALIDATION_ERROR');
    }
    if (actor.role !== 'super_admin' && encounter.clinicId !== actor.clinicId) {
      throw new HttpError(403, 'Cross-clinic access is forbidden', 'FORBIDDEN');
    }

    const transcripts = await this.store.listTranscripts(encounter.id);
    if (transcripts.length === 0) {
      throw new HttpError(
        409,
        'No transcript recorded for encounter; submit transcript first.',
        'STALE_VERSION'
      );
    }

    const targetTranscriptId = input.transcriptVersionId || transcripts[0].id;
    const targetTranscript = transcripts.find((t) => t.id === targetTranscriptId);
    if (!targetTranscript) {
      throw new HttpError(
        409,
        'Referenced transcriptVersionId does not exist for this encounter.',
        'STALE_VERSION'
      );
    }
    if (targetTranscript.id !== transcripts[0].id) {
      throw new HttpError(
        409,
        'Stale transcriptVersionId: a newer transcript version exists for this encounter.',
        'STALE_VERSION'
      );
    }

    const [patient, clinic] = await Promise.all([
      this.store.getPatient(encounter.patientId),
      this.store.getClinic(encounter.clinicId),
    ]);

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

    let rawDraftUnknown = input.soapDraft;
    let rawFactsUnknown = input.facts;
    let modelId = 'clinician-or-submitted-v1';

    if (!rawDraftUnknown) {
      const generated = await this.draftGenerator.generateV1GroundedDraft({
        patientContext,
        transcriptText: targetTranscript.rawText,
        transcriptVersionId: targetTranscript.id,
      });
      rawDraftUnknown = generated.soapDraft;
      rawFactsUnknown = generated.facts;
      modelId = generated.modelId;

      await this.store.recordModelRun({
        encounterId: encounter.id,
        stage: 'soap',
        adapterName: 'V1GroundedDraftGenerator',
        modelId: generated.modelId,
        checkpointVersion: null,
        promptVersion: generated.promptVersion,
        latencyMs: generated.latencyMs,
        status: 'ok',
      });
    }

    const parsedDraft = V1SOAPDraftSchema.safeParse(rawDraftUnknown);
    if (!parsedDraft.success) {
      throw new HttpError(
        400,
        'Structured v1 SOAP draft failed schema validation.',
        'VALIDATION_ERROR'
      );
    }

    // Hard deterministic evidence gate
    const gate = runDeterministicEvidenceGate({
      encounterTranscripts: transcripts,
      targetTranscriptId: targetTranscript.id,
      rawDraft: parsedDraft.data,
      rawFacts: rawFactsUnknown || [],
    });

    const storagePayload = v1DraftToStoragePayload(gate.draft);
    const contentSha256 = computeSoapContentHash(storagePayload);
    const versions = await this.store.listNoteVersions(encounter.id);
    const parentVersionId = versions[0]?.id ?? null;

    const evidenceSpans: Array<Omit<EvidenceSpanRecord, 'id' | 'soapVersionId' | 'createdAt'>> =
      gate.facts.map((f) => ({
        transcriptId: f.evidence?.transcript_version_id ?? targetTranscript.id,
        section: f.field_path.startsWith('objective')
          ? 'O'
          : f.field_path.startsWith('assessment')
            ? 'A'
            : f.field_path.startsWith('plan')
              ? 'P'
              : 'S',
        claimPath: f.field_path,
        claimText: f.value,
        sourceQuote: f.evidence?.quote ?? null,
        startOffset: f.evidence?.start_offset ?? null,
        endOffset: f.evidence?.end_offset ?? null,
        epistemicStatus: f.polarity,
        temporality: f.temporality,
        provenance: f.provenance,
        verificationStatus: f.provenance === 'clinician_entered' ? 'supported' : 'supported',
      }));

    const safetyAlerts: Array<Omit<SafetyAlertRecord, 'id' | 'soapVersionId' | 'createdAt'>> = [
      ...runDeterministicSafetyEngine(storagePayload.plan.prescriptions, patientContext),
      ...gate.contradictions.map((c) => ({
        alertType: 'Faithfulness Contradiction',
        severity: 'High' as const,
        message: `${c.field_path}: ${c.reason}`,
        source: 'deterministic-evidence-gate',
        acknowledgedBy: null,
        acknowledgedAt: null,
      })),
    ];

    const billingSuggestions = [
      ...(gate.draft.billing_suggestions?.icd_10_codes || []).map((c) => ({
        codeSystem: 'ICD-10' as const,
        code: c.code,
        description: c.description,
        confidence: c.confidence,
        rationale: null,
        isConfirmedByDoctor: false,
        verifyBeforeBilling: true as const,
      })),
      ...(gate.draft.billing_suggestions?.cpt_codes || []).map((c) => ({
        codeSystem: 'CPT' as const,
        code: c.code,
        description: c.description,
        confidence: null,
        rationale: c.rationale,
        isConfirmedByDoctor: false,
        verifyBeforeBilling: true as const,
      })),
    ];

    const saved = await this.store.createDraftVersion({
      encounterId: encounter.id,
      transcriptId: targetTranscript.id,
      soapPayload: storagePayload,
      contentSha256,
      createdBy: actor.sub,
      parentVersionId,
      evidenceSpans,
      safetyAlerts,
      billingSuggestions,
    });

    await this.audit.log({
      clinicId: encounter.clinicId,
      actorUserId: actor.sub,
      actorRole: actor.role,
      action: 'note.v1_grounded_draft_created',
      resourceType: 'soap_note_version',
      resourceId: saved.version.id,
      metadata: {
        encounterId: encounter.id,
        transcriptVersionId: targetTranscript.id,
        versionNumber: saved.version.versionNumber,
        modelId,
        factCount: gate.facts.length,
        missingCount: gate.missing_information.length,
        contradictionCount: gate.contradictions.length,
      },
      clientIp,
    });

    return {
      version: saved.version,
      soapDraft: gate.draft,
      facts: gate.facts,
      missing_information: gate.missing_information,
      contradictions: gate.contradictions,
      safetyAlerts: saved.safetyAlerts,
      billingSuggestions: saved.billingSuggestions,
      verifyBeforeBilling: true as const,
    };
  }
}
