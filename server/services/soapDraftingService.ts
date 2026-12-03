import { GeminiSOAPGeneratorAdapter } from '../adapters/geminiSoapAdapter';
import { RemoteQwenSOAPAdapter } from '../adapters/httpInferenceAdapter';
import { PatientContextInput } from '../adapters/types';
import { ServerConfig } from '../config/env';
import { ClinicalStore } from '../db/store';
import { HttpError } from '../middleware/security';
import {
  BillingSuggestionRecord,
  ClinicalEntity,
  ConceptCandidate,
  SOAPNotePayload,
} from '../types/clinical';

export class SoapDraftingService {
  constructor(
    private readonly config: ServerConfig,
    private readonly store: ClinicalStore,
    private readonly geminiAdapter: GeminiSOAPGeneratorAdapter,
    private readonly qwenAdapter: RemoteQwenSOAPAdapter
  ) {}

  async generateDraft(input: {
    encounterId: string;
    patientContext: PatientContextInput;
    transcriptText: string;
    entities: ClinicalEntity[];
    candidates: ConceptCandidate[];
    preferredProvider?: 'gemini' | 'qwen' | 'auto';
  }): Promise<{
    soapNote: SOAPNotePayload;
    billingSuggestions: Array<Omit<BillingSuggestionRecord, 'id' | 'soapVersionId' | 'createdAt'>>;
    modelId: string;
  }> {
    const provider = input.preferredProvider || this.config.soapProvider;
    const useQwen =
      provider === 'qwen' || (provider === 'auto' && Boolean(this.config.inferenceBaseUrl));

    let result: {
      soapNote: SOAPNotePayload;
      modelId: string;
      promptVersion: string;
      latencyMs: number;
    };

    if (useQwen) {
      if (!this.config.inferenceBaseUrl) {
        throw new HttpError(503, 'Qwen inference endpoint is not configured', 'INFERENCE_UNCONFIGURED');
      }
      result = await this.qwenAdapter.generateDraft({
        patientContext: input.patientContext,
        transcriptText: input.transcriptText,
        extractedEntities: input.entities,
        conceptCandidates: input.candidates,
      });
    } else {
      if (!this.geminiAdapter.isConfigured()) {
        throw new HttpError(
          503,
          'No SOAP generation provider is configured (set GEMINI_API_KEY or INFERENCE_BASE_URL)',
          'SOAP_PROVIDER_UNCONFIGURED'
        );
      }
      result = await this.geminiAdapter.generateDraft({
        patientContext: input.patientContext,
        transcriptText: input.transcriptText,
      });
    }

    await this.store.recordModelRun({
      encounterId: input.encounterId,
      stage: 'soap',
      adapterName: useQwen ? 'RemoteQwenSOAPAdapter' : 'GeminiSOAPGeneratorAdapter',
      modelId: result.modelId,
      checkpointVersion: null,
      promptVersion: result.promptVersion,
      latencyMs: result.latencyMs,
      status: 'ok',
    });

    // Enforce ICD-10 and CPT stay unconfirmed suggestions by default
    const sanitizedNote: SOAPNotePayload = {
      ...result.soapNote,
      billing_suggestions: result.soapNote.billing_suggestions
        ? {
            icd_10_codes: result.soapNote.billing_suggestions.icd_10_codes.map((c) => ({
              ...c,
              confirmed: false,
            })),
            cpt_codes: result.soapNote.billing_suggestions.cpt_codes.map((c) => ({
              ...c,
              confirmed: false,
            })),
          }
        : undefined,
    };

    const billingSuggestions: Array<
      Omit<BillingSuggestionRecord, 'id' | 'soapVersionId' | 'createdAt'>
    > = [];

    for (const icd of sanitizedNote.billing_suggestions?.icd_10_codes || []) {
      billingSuggestions.push({
        codeSystem: 'ICD-10',
        code: icd.code,
        description: icd.description,
        confidence: icd.confidence,
        rationale: null,
        isConfirmedByDoctor: false,
        verifyBeforeBilling: true,
      });
    }

    for (const cpt of sanitizedNote.billing_suggestions?.cpt_codes || []) {
      billingSuggestions.push({
        codeSystem: 'CPT',
        code: cpt.code,
        description: cpt.description,
        confidence: null,
        rationale: cpt.rationale,
        isConfirmedByDoctor: false,
        verifyBeforeBilling: true,
      });
    }

    return {
      soapNote: sanitizedNote,
      billingSuggestions,
      modelId: result.modelId,
    };
  }
}
