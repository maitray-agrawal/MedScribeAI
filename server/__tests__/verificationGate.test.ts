// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MemoryClinicalStore } from '../db/memoryStore';
import {
  runDeterministicSafetyEngine,
  VerificationService,
} from '../services/verificationService';
import { buildSampleSoapNote } from './testHelpers';

describe('Verification Hard Gate, Missing-Evidence Neutrality & Drug Safety', () => {
  it('marks missing evidence as unknown (neutral), NEVER contradiction', async () => {
    const store = new MemoryClinicalStore(true);
    const service = new VerificationService(store, {
      verify: async () => ({
        items: [
          {
            claimPath: 'objective.vital_signs',
            claimText: 'BP 120/80 mmHg',
            section: 'O',
            sourceQuote: null,
            startOffset: null,
            endOffset: null,
            epistemicStatus: 'present',
            temporality: 'current',
            status: 'contradicted', // Even if secondary verifier tries to mark ungrounded claim contradicted
          },
        ],
        modelId: 'xlmr-secondary-test',
        latencyMs: 3,
      }),
    });

    const soapNote = buildSampleSoapNote({
      subjective: {
        chief_complaint: 'Mild headache for 1 day',
        history_of_present_illness: 'Mild headache for 1 day.',
        current_medications: [],
        allergies: ['NKDA'],
      },
      objective: {
        vital_signs: 'BP 120/80 mmHg',
        physical_exam: 'Not performed/documented',
        labs_and_imaging: 'None reviewed',
      },
    });

    const result = await service.verifyDraft({
      encounterId: 'enc-1',
      transcriptId: 'tr-1',
      transcriptText: 'Patient reports mild headache for 1 day.',
      soapNote,
      patientContext: {},
    });

    const vitalSpan = result.evidenceSpans.find(
      (s) => s.claimPath === 'objective.vital_signs'
    );
    expect(vitalSpan).toBeDefined();
    expect(vitalSpan?.sourceQuote).toBeNull();
    expect(vitalSpan?.verificationStatus).toBe('unknown');
    expect(result.verificationSummary.contradictedCount).toBe(0);
    expect(result.verificationSummary.gatePassed).toBe(true);
  });

  it('flags deterministic contradiction on negation flip or dosage mismatch', async () => {
    const store = new MemoryClinicalStore(true);
    const service = new VerificationService(store, {
      verify: async () => ({ items: [], modelId: 'none', latencyMs: 1 }),
    });

    const soapNote = buildSampleSoapNote({
      subjective: {
        chief_complaint: 'Fever present',
        history_of_present_illness: 'Patient has fever.',
        current_medications: [],
        allergies: ['NKDA'],
      },
      plan: {
        prescriptions: [
          {
            medication: 'Paracetamol',
            dosage: '1000mg',
            frequency: 'twice daily',
            instructions: '',
          },
        ],
        diagnostic_tests_ordered: [],
        patient_education: 'Rest',
        follow_up: '2 days',
      },
    });

    const result = await service.verifyDraft({
      encounterId: 'enc-2',
      transcriptId: 'tr-2',
      transcriptText:
        'Patient denies fever. Prescribed Paracetamol 500mg twice daily.',
      soapNote,
      patientContext: {},
    });

    const hpi = result.evidenceSpans.find(
      (s) => s.claimPath === 'subjective.history_of_present_illness'
    );
    const rx = result.evidenceSpans.find(
      (s) => s.claimPath === 'plan.prescriptions[0]'
    );
    expect(hpi?.verificationStatus).toBe('contradicted');
    expect(rx?.verificationStatus).toBe('contradicted');
    expect(result.verificationSummary.gatePassed).toBe(false);
  });

  it('detects allergy contraindications, drug-drug interactions, duplicates, and unchecked drugs', () => {
    const alerts = runDeterministicSafetyEngine(
      [
        {
          medication: 'Amoxicillin',
          dosage: '500mg',
          frequency: 'TID',
          instructions: '',
        },
        {
          medication: 'Ibuprofen',
          dosage: '400mg',
          frequency: 'BID',
          instructions: '',
        },
        {
          medication: 'Ibuprofen',
          dosage: '400mg',
          frequency: 'BID',
          instructions: '',
        },
        {
          medication: 'Cetirizine',
          dosage: '10mg',
          frequency: 'OD',
          instructions: '',
        },
      ],
      {
        knownAllergies: 'Penicillin',
        currentMedications: 'Amlodipine 5mg',
      }
    );

    expect(alerts.some((a) => a.alertType === 'Allergy Alert' && a.severity === 'High')).toBe(true);
    expect(alerts.some((a) => a.message.includes('NSAID + Antihypertensive'))).toBe(true);
    expect(alerts.some((a) => a.message.includes('DUPLICATE PRESCRIPTION DETECTED'))).toBe(true);
    expect(alerts.some((a) => a.message.includes("Unchecked Medication: 'Cetirizine'"))).toBe(true);
  });
});
