export type UserRole = 'doctor' | 'nurse' | 'chw' | 'admin';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  clinicId?: string;
  clinicName?: string;
}

export interface AuthSession {
  authenticated: boolean;
  user: AuthUser | null;
  token?: string;
  expiresAt?: string;
}

export type EncounterWorkflowStatus =
  | 'intake'
  | 'draft'
  | 'in_review'
  | 'approved'
  | 'rejected';

export type ClinicalVerificationLabel =
  | 'SUPPORTED'
  | 'CONTRADICTED'
  | 'NOT_ESTABLISHED';

export interface EvidenceSpan {
  id?: string;
  section?: 'subjective' | 'objective' | 'assessment' | 'plan' | string;
  field?: string;
  claim: string;
  label: ClinicalVerificationLabel;
  transcriptQuote?: string;
  startOffset?: number;
  endOffset?: number;
  reason?: string;
  confidenceScore?: number;
}

export type UncertainSpanCategory =
  | 'medication'
  | 'dosage'
  | 'allergy'
  | 'vital'
  | 'negation'
  | 'foreign_script'
  | string;

export interface TranscriptUncertainSpan {
  id?: string;
  text: string;
  normalizedText?: string;
  category: UncertainSpanCategory;
  startOffset?: number;
  endOffset?: number;
  reason?: string;
  confidence?: number;
}

export interface TranscriptComparison {
  rawText: string;
  normalizedText: string;
  language: string;
  script: string;
  uncertainSpans: TranscriptUncertainSpan[];
  warnings: string[];
  manualReviewRequired: boolean;
}

export interface PatientInfo {
  id?: string;
  name: string;
  age: number | string;
  sex?: 'Male' | 'Female' | 'Other' | string;
  gender?: string;
  medicalHistory?: string;
  currentMedications?: string;
  knownAllergies?: string;
  encounterType?: string; // e.g. "Routine Follow-up", "Acute Visit", "Antenatal Care"
  clinicLocation?: string;
}

export interface Prescription {
  medication: string;
  dosage: string;
  frequency: string;
  instructions: string;
  duration?: string;
}

export interface Subjective {
  chief_complaint: string;
  history_of_present_illness: string;
  review_of_systems?: string;
  current_medications: string[];
  allergies: string[];
}

export interface Objective {
  vital_signs: string;
  physical_exam: string;
  labs_and_imaging: string;
}

export interface Assessment {
  primary_diagnosis: string;
  differential_diagnoses: string[];
  clinical_summary: string;
}

export interface Plan {
  prescriptions: Prescription[];
  diagnostic_tests_ordered: string[];
  patient_education: string;
  follow_up: string;
}

export interface ICD10Code {
  code: string;
  description: string;
  confidence: 'High' | 'Medium' | 'Low';
}

export interface CPTCode {
  code: string;
  description: string;
  rationale: string;
}

export interface BillingSuggestions {
  icd_10_codes: ICD10Code[];
  cpt_codes: CPTCode[];
}

export interface BillingSuggestionState extends BillingSuggestions {
  verifiedByClinician: boolean;
  verifiedBy?: string;
  verifiedAt?: string;
}

export interface SafetyAlert {
  type: 'Drug Interaction' | 'Allergy Alert' | 'Missing Info' | 'Red Flag' | string;
  severity: 'High' | 'Medium' | 'Low';
  message: string;
}

export interface MetaInfo {
  uncertainty_flagged: boolean;
  time_saved_estimate_minutes: number;
}

export interface SectionDocumentationScore {
  score: number; // 0 - 100 percentage score representing transcript support & detail completeness
  reasoning: string;
  missing_information?: string[];
}

export interface DocumentationConfidence {
  overall_score: number;
  subjective: SectionDocumentationScore;
  objective: SectionDocumentationScore;
  assessment: SectionDocumentationScore;
  plan: SectionDocumentationScore;
}

export interface SOAPNote {
  subjective: Subjective;
  objective: Objective;
  assessment: Assessment;
  plan: Plan;
  billing_suggestions?: BillingSuggestions;
  billing_state?: BillingSuggestionState;
  safety_alerts?: SafetyAlert[];
  meta?: MetaInfo;
  documentation_confidence?: DocumentationConfidence;
  evidence_spans?: EvidenceSpan[];
  transcript_comparison?: TranscriptComparison;
  workflow_status?: EncounterWorkflowStatus;
  version?: number;
  version_id?: string;
  content_hash?: string;
}

export interface SOAPVersionRecord {
  version: number;
  versionId: string;
  hash?: string;
  createdAt: string;
  createdBy?: string;
  createdByRole?: UserRole;
  status: EncounterWorkflowStatus;
  soapNote: SOAPNote;
  reviewComment?: string;
}

export interface EncounterRecord {
  id: string;
  timestamp: string;
  patientId?: string;
  clinicId?: string;
  patientInfo: PatientInfo;
  encounterType?: string;
  transcript: string;
  soapNote: SOAPNote;
  status: EncounterWorkflowStatus | 'finalized';
  workflowStatus?: EncounterWorkflowStatus;
  currentVersion?: number;
  versionId?: string;
  contentHash?: string;
  versions?: SOAPVersionRecord[];
  transcriptComparison?: TranscriptComparison;
  evidenceSpans?: EvidenceSpan[];
  approvedBy?: string;
  approvedAt?: string;
  rejectionReason?: string;
  notesEdited?: boolean;
}

export interface AuditEventRecord {
  id: string;
  encounterId?: string;
  actorId?: string;
  actorName?: string;
  actorRole?: UserRole;
  action: string;
  timestamp: string;
  details?: Record<string, unknown>;
}

export interface SampleScenario {
  id: string;
  title: string;
  category: string;
  description: string;
  patientInfo: PatientInfo;
  transcript: string;
}
