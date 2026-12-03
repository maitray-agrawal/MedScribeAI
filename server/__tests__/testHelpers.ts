import { randomUUID } from 'node:crypto';
import { createApp, AppOverrides } from '../app';
import { MemoryClinicalStore } from '../db/memoryStore';
import { UserRole } from '../types/auth';
import { SOAPNotePayload } from '../types/clinical';
import { hashPassword } from '../utils/crypto';

export const DEFAULT_CLINIC_ID = '00000000-0000-4000-8000-000000000010';
export const OTHER_CLINIC_ID = '00000000-0000-4000-8000-000000000020';

export function buildSampleSoapNote(overrides: Partial<SOAPNotePayload> = {}): SOAPNotePayload {
  return {
    subjective: {
      chief_complaint: 'High fever and chills for 3 days',
      history_of_present_illness: 'Patient reports high fever and chills for 3 days.',
      review_of_systems: 'Positive for fever; denies cough.',
      current_medications: ['Amlodipine 5mg daily'],
      allergies: ['Penicillin'],
      ...overrides.subjective,
    },
    objective: {
      vital_signs: 'BP 130/84 mmHg, Temp 38.9 C',
      physical_exam: 'Not performed/documented',
      labs_and_imaging: 'None reviewed',
      ...overrides.objective,
    },
    assessment: {
      primary_diagnosis: 'Acute febrile illness, suspect malaria',
      differential_diagnoses: ['Dengue fever', 'Viral syndrome'],
      clinical_summary: 'Patient presents with 3-day fever and elevated temperature.',
      ...overrides.assessment,
    },
    plan: {
      prescriptions: [
        {
          medication: 'Paracetamol',
          dosage: '500mg',
          frequency: 'every 8 hours as needed',
          duration: '5 days',
          instructions: 'Take after meals',
        },
      ],
      diagnostic_tests_ordered: ['Malaria RDT', 'CBC'],
      patient_education: 'Maintain hydration and return if red flag symptoms develop.',
      follow_up: 'Follow up in 48 hours.',
      ...overrides.plan,
    },
    billing_suggestions: overrides.billing_suggestions || {
      icd_10_codes: [{ code: 'R50.9', description: 'Fever, unspecified', confidence: 'Medium' }],
      cpt_codes: [
        {
          code: '99213',
          description: 'Office outpatient visit, low complexity',
          rationale: 'Acute febrile evaluation',
        },
      ],
    },
    safety_alerts: overrides.safety_alerts || [],
    meta: overrides.meta || { uncertainty_flagged: false, time_saved_estimate_minutes: 10 },
    documentation_confidence: overrides.documentation_confidence || {
      overall_score: 86,
      subjective: { score: 90, reasoning: 'CC and HPI captured', missing_information: [] },
      objective: { score: 75, reasoning: 'Vitals documented', missing_information: ['Physical exam'] },
      assessment: { score: 88, reasoning: 'Working diagnosis supported', missing_information: [] },
      plan: { score: 91, reasoning: 'Clear prescription and follow-up', missing_information: [] },
    },
  };
}

export function createTestHarness(overrides: AppOverrides = {}) {
  const store = new MemoryClinicalStore(true);
  const now = new Date().toISOString();

  store.seedClinic({
    id: OTHER_CLINIC_ID,
    organizationId: '00000000-0000-4000-8000-000000000002',
    name: 'Other Clinic',
    address: '200 Other St',
    prescriptionHeader: null,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });

  const passwordHash = hashPassword('Password123!');
  const users: Record<string, { id: string; email: string; role: UserRole; clinicId: string }> = {
    doctor: {
      id: randomUUID(),
      email: 'doctor@medscribe.test',
      role: 'doctor',
      clinicId: DEFAULT_CLINIC_ID,
    },
    receptionist: {
      id: randomUUID(),
      email: 'reception@medscribe.test',
      role: 'receptionist',
      clinicId: DEFAULT_CLINIC_ID,
    },
    clinicAdmin: {
      id: randomUUID(),
      email: 'admin@medscribe.test',
      role: 'clinic_admin',
      clinicId: DEFAULT_CLINIC_ID,
    },
    superAdmin: {
      id: randomUUID(),
      email: 'super@medscribe.test',
      role: 'super_admin',
      clinicId: DEFAULT_CLINIC_ID,
    },
    patient: {
      id: randomUUID(),
      email: 'patient@medscribe.test',
      role: 'patient',
      clinicId: DEFAULT_CLINIC_ID,
    },
    otherDoctor: {
      id: randomUUID(),
      email: 'otherdoc@medscribe.test',
      role: 'doctor',
      clinicId: OTHER_CLINIC_ID,
    },
  };

  for (const u of Object.values(users)) {
    store.seedUser({
      id: u.id,
      clinicId: u.clinicId,
      email: u.email,
      passwordHash,
      role: u.role,
      fullName: `Test ${u.role}`,
      credentials: u.role === 'doctor' ? 'MD' : null,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
  }

  const fakeSoapAdapter = {
    isConfigured: () => true,
    generateDraft: async () => ({
      soapNote: buildSampleSoapNote(),
      modelId: 'mock-soap-model',
      promptVersion: 'test-v1',
      latencyMs: 12,
    }),
  };

  const { app, config } = createApp({
    store,
    geminiAdapter: fakeSoapAdapter as never,
    config: {
      authSecret: 'test-auth-secret-32-chars-minimum-ok',
      geminiApiKey: 'test-key-never-logged',
      enableLangId: false,
      enableTranscriptPostprocessing: false,
      ...overrides.config,
    },
    ...overrides,
  });

  return { app, store, config, users };
}
