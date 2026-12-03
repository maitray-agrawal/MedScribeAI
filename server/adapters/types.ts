import {
  ClinicalEntity,
  ConceptCandidate,
  SOAPNotePayload,
} from '../types/clinical';

export interface PatientContextInput {
  name?: string;
  age?: number | string;
  sex?: string;
  gender?: string;
  medicalHistory?: string;
  currentMedications?: string;
  knownAllergies?: string;
  encounterType?: string;
  clinicLocation?: string;
}

export interface ASRAdapter {
  transcribe(input: {
    audioBase64?: string;
    audioUrl?: string;
    mimeType: string;
    languageHint?: string;
  }): Promise<{
    rawText: string;
    detectedLanguage: string | null;
    modelId: string;
    latencyMs: number;
  }>;
}

export interface LanguageIdAdapter {
  detect(input: { text?: string; audioBase64?: string }): Promise<{
    languageCode: string | null;
    confidence: number;
    modelId: string;
    latencyMs: number;
    nonBlocking: true;
  }>;
}

export interface PostprocessorAdapter {
  postprocess(input: { rawText: string; languageCode?: string | null }): Promise<{
    postprocessedText: string;
    modelId: string;
    latencyMs: number;
  }>;
}

export interface ClinicalIEAdapter {
  extract(input: { transcriptText: string; languageCode?: string | null }): Promise<{
    entities: ClinicalEntity[];
    modelId: string;
    latencyMs: number;
  }>;
}

export interface ConceptNormalizerAdapter {
  normalize(input: { entities: ClinicalEntity[] }): Promise<{
    candidates: ConceptCandidate[];
    modelId: string;
    latencyMs: number;
  }>;
}

export interface SOAPGeneratorAdapter {
  generateDraft(input: {
    patientContext: PatientContextInput;
    transcriptText: string;
    audioBase64?: string;
    audioMimeType?: string;
    extractedEntities?: ClinicalEntity[];
    conceptCandidates?: ConceptCandidate[];
  }): Promise<{
    soapNote: SOAPNotePayload;
    modelId: string;
    promptVersion: string;
    latencyMs: number;
  }>;
}

export interface FaithfulnessVerificationItem {
  claimPath: string;
  claimText: string;
  section: 'S' | 'O' | 'A' | 'P';
  sourceQuote: string | null;
  startOffset: number | null;
  endOffset: number | null;
  epistemicStatus: 'present' | 'absent' | 'uncertain';
  temporality: 'current' | 'past' | 'planned' | 'unknown';
  status: 'supported' | 'unknown' | 'contradicted';
  reason?: string;
}

export interface FaithfulnessVerifierAdapter {
  verify(input: {
    transcriptText: string;
    soapNote: SOAPNotePayload;
  }): Promise<{
    items: FaithfulnessVerificationItem[];
    modelId: string;
    latencyMs: number;
  }>;
}
