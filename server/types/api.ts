import { z } from 'zod';
import { SOAPNoteSchema } from './clinical';

export const LegacyPatientInfoSchema = z
  .object({
    id: z.string().optional(),
    name: z.string().max(200).optional(),
    age: z.union([z.number(), z.string()]).optional(),
    sex: z.string().max(50).optional(),
    gender: z.string().max(50).optional(),
    medicalHistory: z.string().max(4000).optional(),
    currentMedications: z.string().max(4000).optional(),
    knownAllergies: z.string().max(2000).optional(),
    encounterType: z.string().max(200).optional(),
    clinicLocation: z.string().max(200).optional(),
  })
  .optional();

export const LegacyGenerateRequestSchema = z
  .object({
    patientInfo: LegacyPatientInfoSchema,
    transcript: z.string().max(200000).optional(),
    audioBase64: z.string().max(35000000).optional(),
    audioMimeType: z.string().max(120).optional(),
  })
  .refine(
    (data) => Boolean((data.transcript && data.transcript.trim()) || (data.audioBase64 && data.audioBase64.trim())),
    {
      message: 'Either consultation transcript text or audio input is required.',
    }
  );

export const ClinicPatchSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  address: z.string().trim().max(500).nullable().optional(),
  prescriptionHeader: z.string().trim().max(500).nullable().optional(),
});

export const PatientCreateSchema = z.object({
  userId: z.string().uuid().optional(),
  mrn: z.string().trim().max(100).optional(),
  fullName: z.string().trim().min(1).max(200),
  dobOrAge: z.union([z.string().trim().min(1).max(50), z.number().finite()]),
  sex: z.string().trim().max(50).optional(),
  medicalHistory: z.string().max(4000).optional(),
  currentMedications: z.string().max(4000).optional(),
  knownAllergies: z.string().max(2000).optional(),
});

export const PatientPatchSchema = PatientCreateSchema.partial();

export const EncounterCreateSchema = z.object({
  patientId: z.string().uuid(),
  attendingDoctorId: z.string().uuid().optional(),
  encounterType: z.string().trim().min(1).max(200).default('Primary Care Consultation'),
});

export const AudioUploadUrlRequestSchema = z.object({
  mimeType: z
    .string()
    .trim()
    .refine(
      (val) => ['audio/webm', 'audio/wav', 'audio/mp3', 'audio/mpeg', 'audio/ogg', 'audio/mp4', 'audio/m4a'].includes(val),
      'Unsupported audio MIME type'
    ),
  sizeBytes: z.number().int().min(1).max(10485760),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
});

export const TranscribeRequestSchema = z
  .object({
    manualText: z.string().max(200000).optional(),
    audioAssetId: z.string().uuid().optional(),
    audioBase64: z.string().max(35000000).optional(),
    audioMimeType: z.string().max(120).optional(),
    languageHint: z.string().max(20).optional(),
    language: z.string().max(20).optional(),
  })
  .refine(
    (d) => Boolean((d.manualText && d.manualText.trim()) || d.audioAssetId || (d.audioBase64 && d.audioBase64.trim())),
    { message: 'manualText, audioAssetId, or audioBase64 is required.' }
  );

export const GenerateDraftRequestSchema = z.object({
  transcriptId: z.string().uuid().optional(),
  provider: z.enum(['gemini', 'qwen', 'auto']).default('auto'),
});

export const BillingSuggestionInputSchema = z.object({
  codeSystem: z.enum(['ICD-10', 'CPT']),
  code: z.string().trim().min(1).max(40),
  description: z.string().trim().min(1).max(300),
  confidence: z.string().max(40).optional(),
  rationale: z.string().max(500).optional(),
  isConfirmedByDoctor: z.boolean().default(false),
});

export const DraftPatchRequestSchema = z.object({
  soapNote: SOAPNoteSchema,
  expectedContentHash: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
  billingSuggestions: z.array(BillingSuggestionInputSchema).optional(),
  acknowledgedAlertIds: z.array(z.string().uuid()).optional(),
});

export const ApproveNoteRequestSchema = z.object({
  noteVersionId: z.string().uuid(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/i, 'contentHash must be a 64-char hex SHA-256'),
  attestationNote: z.string().max(1000).optional(),
});

export const RejectNoteRequestSchema = z.object({
  noteVersionId: z.string().uuid(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/i, 'contentHash must be a 64-char hex SHA-256'),
  reason: z.string().trim().min(1).max(1000),
});

export const V1CreateDraftRequestSchema = z.object({
  transcriptVersionId: z.string().uuid().optional(),
  provider: z.enum(['gemini', 'qwen', 'auto']).default('auto'),
  soapDraft: z.unknown().optional(),
  facts: z.array(z.unknown()).optional(),
});
