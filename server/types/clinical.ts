import { z } from 'zod';

export const PrescriptionSchema = z.object({
  medication: z.string().min(1),
  dosage: z.string().default('Not specified'),
  frequency: z.string().default('Not specified'),
  instructions: z.string().default(''),
  duration: z.string().optional(),
});

export const ICD10CodeSchema = z.object({
  code: z.string().min(1),
  description: z.string().min(1),
  confidence: z.enum(['High', 'Medium', 'Low']).default('Medium'),
  confirmed: z.boolean().optional(),
});

export const CPTCodeSchema = z.object({
  code: z.string().min(1),
  description: z.string().min(1),
  rationale: z.string().default(''),
  confirmed: z.boolean().optional(),
});

export const SafetyAlertSchema = z.object({
  type: z.string().min(1),
  severity: z.enum(['High', 'Medium', 'Low']),
  message: z.string().min(1),
});

export const SectionConfidenceSchema = z.object({
  score: z.number().min(0).max(100),
  reasoning: z.string(),
  missing_information: z.array(z.string()).optional(),
});

export const SOAPNoteSchema = z.object({
  subjective: z.object({
    chief_complaint: z.string(),
    history_of_present_illness: z.string(),
    review_of_systems: z.string().optional(),
    current_medications: z.array(z.string()).default([]),
    allergies: z.array(z.string()).default([]),
  }),
  objective: z.object({
    vital_signs: z.string(),
    physical_exam: z.string(),
    labs_and_imaging: z.string(),
  }),
  assessment: z.object({
    primary_diagnosis: z.string(),
    differential_diagnoses: z.array(z.string()).default([]),
    clinical_summary: z.string(),
  }),
  plan: z.object({
    prescriptions: z.array(PrescriptionSchema).default([]),
    diagnostic_tests_ordered: z.array(z.string()).default([]),
    patient_education: z.string(),
    follow_up: z.string(),
  }),
  billing_suggestions: z
    .object({
      icd_10_codes: z.array(ICD10CodeSchema).default([]),
      cpt_codes: z.array(CPTCodeSchema).default([]),
    })
    .optional(),
  safety_alerts: z.array(SafetyAlertSchema).optional(),
  meta: z
    .object({
      uncertainty_flagged: z.boolean(),
      time_saved_estimate_minutes: z.number(),
    })
    .optional(),
  documentation_confidence: z
    .object({
      overall_score: z.number().min(0).max(100),
      subjective: SectionConfidenceSchema,
      objective: SectionConfidenceSchema,
      assessment: SectionConfidenceSchema,
      plan: SectionConfidenceSchema,
    })
    .optional(),
});

export type SOAPNotePayload = z.infer<typeof SOAPNoteSchema>;
export type PrescriptionItem = z.infer<typeof PrescriptionSchema>;
export type SafetyAlertItem = z.infer<typeof SafetyAlertSchema>;

export const EpistemicStatusSchema = z.enum(['present', 'absent', 'uncertain']);
export const TemporalitySchema = z.enum(['current', 'past', 'planned', 'unknown']);
export const VerificationStatusSchema = z.enum(['supported', 'unknown', 'contradicted']);
export const ExperiencerSchema = z.enum(['patient', 'family', 'other', 'unknown']);

export const V1EvidenceRefSchema = z.object({
  transcript_version_id: z.string().uuid(),
  quote: z.string().min(1),
  start_offset: z.number().int(),
  end_offset: z.number().int(),
});

export const V1ClinicalFactSchema = z.object({
  field_path: z.string().min(1),
  value: z.string().min(1),
  polarity: EpistemicStatusSchema,
  temporality: TemporalitySchema.default('current'),
  experiencer: ExperiencerSchema.default('patient'),
  provenance: z.enum(['ai_extracted', 'clinician_entered']),
  evidence: V1EvidenceRefSchema.nullable(),
});

export const V1PrescriptionSchema = z.object({
  medication: z.string().min(1),
  dosage: z.string().nullable(),
  frequency: z.string().nullable(),
  duration: z.string().nullable().optional().default(null),
  instructions: z.string().nullable().optional().default(null),
});

export const V1SOAPDraftSchema = z.object({
  subjective: z.object({
    chief_complaint: z.string().nullable(),
    history_of_present_illness: z.string().nullable(),
    review_of_systems: z.string().nullable().optional().default(null),
    current_medications: z.array(z.string()).default([]),
    allergies: z.array(z.string()).default([]),
    family_history: z.array(z.string()).default([]),
  }),
  objective: z.object({
    vital_signs: z.string().nullable(),
    physical_exam: z.string().nullable(),
    labs_and_imaging: z.string().nullable(),
  }),
  assessment: z.object({
    primary_diagnosis: z.string().nullable(),
    differential_diagnoses: z.array(z.string()).default([]),
    clinical_summary: z.string().nullable(),
  }),
  plan: z.object({
    prescriptions: z.array(V1PrescriptionSchema).default([]),
    diagnostic_tests_ordered: z.array(z.string()).default([]),
    patient_education: z.string().nullable(),
    follow_up: z.string().nullable(),
  }),
  missing_information: z.array(z.string()).default([]),
  billing_suggestions: z
    .object({
      icd_10_codes: z.array(ICD10CodeSchema).default([]),
      cpt_codes: z.array(CPTCodeSchema).default([]),
    })
    .optional(),
});

export type V1EvidenceRef = z.infer<typeof V1EvidenceRefSchema>;
export type V1ClinicalFact = z.infer<typeof V1ClinicalFactSchema>;
export type V1SOAPDraftPayload = z.infer<typeof V1SOAPDraftSchema>;

export interface ClinicalEntity {
  text: string;
  entityType: 'symptom' | 'medication' | 'dosage' | 'allergy' | 'vital' | 'diagnosis' | 'procedure' | 'other';
  normalizedValue: string;
  epistemicStatus: z.infer<typeof EpistemicStatusSchema>;
  temporality: z.infer<typeof TemporalitySchema>;
  speaker?: 'patient' | 'clinician' | 'unknown';
  startOffset?: number | null;
  endOffset?: number | null;
}

export interface ConceptCandidate {
  sourceText: string;
  vocabulary: 'SNOMED-CT' | 'RxNorm' | 'ICD-10' | 'LOINC';
  code: string;
  display: string;
  score: number;
  isCandidateOnly: true;
}

export interface EvidenceSpanRecord {
  id: string;
  soapVersionId: string;
  transcriptId: string | null;
  section: 'S' | 'O' | 'A' | 'P';
  claimPath: string;
  claimText: string;
  sourceQuote: string | null;
  startOffset: number | null;
  endOffset: number | null;
  epistemicStatus: z.infer<typeof EpistemicStatusSchema>;
  temporality: z.infer<typeof TemporalitySchema>;
  provenance: 'ai_extracted' | 'clinician_entered';
  verificationStatus: z.infer<typeof VerificationStatusSchema>;
  createdAt: string;
}

export interface ClinicRecord {
  id: string;
  organizationId: string;
  name: string;
  address: string | null;
  prescriptionHeader: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PatientRecord {
  id: string;
  clinicId: string;
  userId?: string | null;
  mrn: string | null;
  fullName: string;
  dobOrAge: string;
  sex: string | null;
  medicalHistory: string | null;
  currentMedications: string | null;
  knownAllergies: string | null;
  createdAt: string;
  updatedAt: string;
}

export type EncounterStatus = 'intake' | 'draft' | 'in_review' | 'approved' | 'rejected';

export interface EncounterRecord {
  id: string;
  clinicId: string;
  patientId: string;
  createdBy: string;
  attendingDoctorId: string | null;
  encounterType: string;
  status: EncounterStatus;
  currentVersionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AudioAssetRecord {
  id: string;
  encounterId: string;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number | null;
  sha256: string | null;
  createdAt: string;
}

export interface TranscriptRecord {
  id: string;
  encounterId: string;
  audioAssetId: string | null;
  versionNumber: number;
  sourceType: 'manual' | 'asr';
  languageCode: string | null;
  rawText: string;
  postprocessedText: string | null;
  createdAt: string;
}

export type NoteVersionStatus = 'draft' | 'in_review' | 'approved' | 'rejected' | 'superseded';

export interface SOAPNoteVersionRecord {
  id: string;
  clinicId?: string;
  encounterId: string;
  transcriptId: string | null;
  versionNumber: number;
  status: NoteVersionStatus;
  soapPayload: SOAPNotePayload;
  documentationConfidence: SOAPNotePayload['documentation_confidence'] | null;
  contentSha256: string;
  createdBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  rejectedBy?: string | null;
  rejectedAt?: string | null;
  rejectionReason?: string | null;
  attestationNote: string | null;
  parentVersionId: string | null;
  createdAt: string;
}

export interface NoteApprovalRecord {
  id: string;
  clinicId: string;
  encounterId: string;
  noteVersionId: string;
  actorUserId: string;
  decision: 'approved' | 'rejected';
  contentHash: string;
  attestationNote: string | null;
  decidedAt: string;
}

export interface SafetyAlertRecord {
  id: string;
  soapVersionId: string;
  alertType: string;
  severity: 'High' | 'Medium' | 'Low';
  message: string;
  source: string;
  acknowledgedBy: string | null;
  acknowledgedAt: string | null;
  createdAt: string;
}

export interface BillingSuggestionRecord {
  id: string;
  soapVersionId: string;
  codeSystem: 'ICD-10' | 'CPT';
  code: string;
  description: string;
  confidence: string | null;
  rationale: string | null;
  isConfirmedByDoctor: boolean;
  verifyBeforeBilling: true;
  createdAt: string;
}

export interface ModelRunRecord {
  id: string;
  encounterId: string | null;
  stage: 'asr' | 'langid' | 'postprocess' | 'ie' | 'normalize' | 'soap' | 'verify' | 'safety';
  adapterName: string;
  modelId: string;
  checkpointVersion: string | null;
  promptVersion: string | null;
  latencyMs: number;
  status: 'ok' | 'skipped' | 'error';
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  clinicId: string;
  actorUserId: string | null;
  actorRole: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  metadataJson: Record<string, unknown>;
  ipHash: string | null;
  createdAt: string;
}
