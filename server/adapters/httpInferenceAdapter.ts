import { ServerConfig } from '../config/env';
import {
  ClinicalEntity,
  ConceptCandidate,
  SOAPNotePayload,
  SOAPNoteSchema,
} from '../types/clinical';
import {
  ASRAdapter,
  ClinicalIEAdapter,
  ConceptNormalizerAdapter,
  FaithfulnessVerificationItem,
  FaithfulnessVerifierAdapter,
  LanguageIdAdapter,
  PatientContextInput,
  PostprocessorAdapter,
  SOAPGeneratorAdapter,
} from './types';

export class HttpInferenceClient {
  constructor(
    private readonly baseUrl: string | undefined,
    private readonly apiKey: string | undefined
  ) {}

  isConfigured(): boolean {
    return Boolean(this.baseUrl);
  }

  async postJson<T>(path: string, body: unknown, timeoutMs = 15000): Promise<T> {
    if (!this.baseUrl) {
      throw new Error('INFERENCE_BASE_URL is not configured');
    }
    const url = `${this.baseUrl.replace(/\/$/, '')}${path}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.apiKey) {
      headers['Authorization'] = `Bearer ${this.apiKey}`;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`Inference service HTTP ${res.status}`);
      }
      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }
}

export class RemoteOrStubASRAdapter implements ASRAdapter {
  constructor(private readonly client: HttpInferenceClient) {}

  async transcribe(input: {
    audioBase64?: string;
    audioUrl?: string;
    mimeType: string;
    languageHint?: string;
  }) {
    const start = Date.now();
    if (this.client.isConfigured()) {
      const resp = await this.client.postJson<{
        raw_text: string;
        detected_language?: string | null;
        model_id?: string;
      }>('/v1/asr', {
        audio_base64: input.audioBase64,
        audio_url: input.audioUrl,
        mime_type: input.mimeType,
        language_hint: input.languageHint,
      });
      return {
        rawText: resp.raw_text,
        detectedLanguage: resp.detected_language ?? null,
        modelId: resp.model_id || 'remote-asr',
        latencyMs: Date.now() - start,
      };
    }

    throw new Error(
      'ASR inference service is not configured (set INFERENCE_BASE_URL or submit manual transcript)'
    );
  }
}

export class FlagGuardedLanguageIdAdapter implements LanguageIdAdapter {
  constructor(private readonly client: HttpInferenceClient) {}

  async detect(input: { text?: string; audioBase64?: string }) {
    const start = Date.now();
    if (this.client.isConfigured()) {
      try {
        const resp = await this.client.postJson<{
          language_code: string | null;
          confidence: number;
          model_id: string;
        }>('/v1/langid', { text: input.text, audio_base64: input.audioBase64 }, 4000);
        return {
          languageCode: resp.language_code,
          confidence: resp.confidence,
          modelId: resp.model_id,
          latencyMs: Date.now() - start,
          nonBlocking: true as const,
        };
      } catch {
        // DEC-05: Language ID is strictly non-blocking
      }
    }
    return {
      languageCode: null,
      confidence: 0,
      modelId: 'langid-disabled-or-skipped',
      latencyMs: Date.now() - start,
      nonBlocking: true as const,
    };
  }
}

export class RemoteOrNoopPostprocessorAdapter implements PostprocessorAdapter {
  constructor(private readonly client: HttpInferenceClient) {}

  async postprocess(input: { rawText: string; languageCode?: string | null }) {
    const start = Date.now();
    if (this.client.isConfigured()) {
      const resp = await this.client.postJson<{
        postprocessed_text: string;
        model_id: string;
      }>('/v1/postprocess', {
        raw_text: input.rawText,
        language_code: input.languageCode,
      });
      return {
        postprocessedText: resp.postprocessed_text,
        modelId: resp.model_id,
        latencyMs: Date.now() - start,
      };
    }
    return {
      postprocessedText: input.rawText,
      modelId: 'noop-postprocessor',
      latencyMs: Date.now() - start,
    };
  }
}

export class ClinicalIEInferenceAdapter implements ClinicalIEAdapter {
  constructor(private readonly client: HttpInferenceClient) {}

  async extract(input: { transcriptText: string; languageCode?: string | null }) {
    const start = Date.now();
    if (this.client.isConfigured()) {
      const resp = await this.client.postJson<{
        entities: ClinicalEntity[];
        model_id: string;
      }>('/v1/ie', {
        transcript_text: input.transcriptText,
        language_code: input.languageCode,
      });
      return {
        entities: resp.entities,
        modelId: resp.model_id,
        latencyMs: Date.now() - start,
      };
    }

    // Deterministic lexical fallback extractor (zero hallucination, span-anchored)
    const entities: ClinicalEntity[] = [];
    const text = input.transcriptText;
    const vitalRegex = /\b(?:BP|blood pressure|temp(?:erature)?|HR|pulse|SpO2|RR)\s*[:=]?\s*[0-9]+(?:\/[0-9]+)?(?:\.[0-9]+)?\s*(?:mmHg|°?[CF]|bpm|%)?/gi;
    for (const match of text.matchAll(vitalRegex)) {
      if (match.index !== undefined) {
        entities.push({
          text: match[0],
          entityType: 'vital',
          normalizedValue: match[0].trim(),
          epistemicStatus: 'present',
          temporality: 'current',
          startOffset: match.index,
          endOffset: match.index + match[0].length,
        });
      }
    }

    const negRegex = /\b(?:no|denies|without|negative for)\s+([a-z][a-z\s]{2,30}?)(?=[.,;\n]|$)/gi;
    for (const match of text.matchAll(negRegex)) {
      if (match.index !== undefined) {
        entities.push({
          text: match[0],
          entityType: 'symptom',
          normalizedValue: match[1].trim().toLowerCase(),
          epistemicStatus: 'absent',
          temporality: 'current',
          startOffset: match.index,
          endOffset: match.index + match[0].length,
        });
      }
    }

    return {
      entities,
      modelId: 'deterministic-lexical-ie-v1',
      latencyMs: Date.now() - start,
    };
  }
}

export class ConceptNormalizerInferenceAdapter implements ConceptNormalizerAdapter {
  constructor(private readonly client: HttpInferenceClient) {}

  async normalize(input: { entities: ClinicalEntity[] }) {
    const start = Date.now();
    if (this.client.isConfigured()) {
      const resp = await this.client.postJson<{
        candidates: ConceptCandidate[];
        model_id: string;
      }>('/v1/normalize', { entities: input.entities });
      return {
        candidates: resp.candidates.map((c) => ({ ...c, isCandidateOnly: true as const })),
        modelId: resp.model_id,
        latencyMs: Date.now() - start,
      };
    }

    // Candidates only — never confirmed diagnoses or prescriptions
    const candidates: ConceptCandidate[] = input.entities.slice(0, 10).map((e) => ({
      sourceText: e.text,
      vocabulary: e.entityType === 'medication' ? 'RxNorm' : e.entityType === 'vital' ? 'LOINC' : 'SNOMED-CT',
      code: 'CANDIDATE_UNMAPPED',
      display: e.normalizedValue,
      score: 0.5,
      isCandidateOnly: true,
    }));

    return {
      candidates,
      modelId: 'candidate-normalizer-stub-v1',
      latencyMs: Date.now() - start,
    };
  }
}

export class RemoteQwenSOAPAdapter implements SOAPGeneratorAdapter {
  constructor(private readonly client: HttpInferenceClient) {}

  async generateDraft(input: {
    patientContext: PatientContextInput;
    transcriptText: string;
    extractedEntities?: ClinicalEntity[];
    conceptCandidates?: ConceptCandidate[];
  }) {
    const start = Date.now();
    const resp = await this.client.postJson<{
      soap_note: unknown;
      model_id: string;
      prompt_version?: string;
    }>('/v1/soap', {
      patient_context: input.patientContext,
      transcript_text: input.transcriptText,
      extracted_entities: input.extractedEntities || [],
      concept_candidates: input.conceptCandidates || [],
    });
    const soapNote: SOAPNotePayload = SOAPNoteSchema.parse(resp.soap_note);
    return {
      soapNote,
      modelId: resp.model_id,
      promptVersion: resp.prompt_version || 'qwen-soap-v1',
      latencyMs: Date.now() - start,
    };
  }
}

export class RemoteFaithfulnessVerifierAdapter implements FaithfulnessVerifierAdapter {
  constructor(private readonly client: HttpInferenceClient) {}

  async verify(input: { transcriptText: string; soapNote: SOAPNotePayload }) {
    const start = Date.now();
    if (this.client.isConfigured()) {
      const resp = await this.client.postJson<{
        items: FaithfulnessVerificationItem[];
        model_id: string;
      }>('/v1/verify', {
        transcript_text: input.transcriptText,
        soap_note: input.soapNote,
      });
      return {
        items: resp.items,
        modelId: resp.model_id,
        latencyMs: Date.now() - start,
      };
    }

    return {
      items: [],
      modelId: 'xlmr-verifier-unconfigured',
      latencyMs: Date.now() - start,
    };
  }
}

export function createInferenceAdapters(config: ServerConfig) {
  const http = new HttpInferenceClient(config.inferenceBaseUrl, config.inferenceApiKey);
  return {
    http,
    asr: new RemoteOrStubASRAdapter(http),
    langId: new FlagGuardedLanguageIdAdapter(http),
    postprocessor: new RemoteOrNoopPostprocessorAdapter(http),
    ie: new ClinicalIEInferenceAdapter(http),
    normalizer: new ConceptNormalizerInferenceAdapter(http),
    qwenSoap: new RemoteQwenSOAPAdapter(http),
    verifier: new RemoteFaithfulnessVerifierAdapter(http),
  };
}
