import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import fs from 'fs';
import path from 'path';
import App from '../App';
import { BillingCodingPanel } from '../components/BillingCodingPanel';
import { EvidenceTab } from '../components/soap-note/EvidenceTab';
import { TranscriptInput } from '../components/TranscriptInput';
import { LanguageProvider } from '../i18n';
import { exportToFHIRBundle } from '../utils/fhirConverter';
import { SOAPNote } from '../types';

const draftNoteFixture: SOAPNote = {
  subjective: {
    chief_complaint: 'High fever and chills for 3 days',
    history_of_present_illness: 'Intermittent evening fever with body aches.',
    review_of_systems: 'Positive for fever, chills; negative for dyspnea.',
    current_medications: ['Paracetamol 500mg'],
    allergies: ['NKDA'],
  },
  objective: {
    vital_signs: 'Temp 38.8°C, BP 118/76 mmHg, HR 96 bpm',
    physical_exam: 'Alert, mild dehydration',
    labs_and_imaging: 'Malaria RDT pending',
  },
  assessment: {
    primary_diagnosis: 'Acute febrile illness',
    differential_diagnoses: ['Uncomplicated malaria', 'Dengue fever'],
    clinical_summary: 'Three-day febrile illness requiring confirmatory test.',
  },
  plan: {
    prescriptions: [
      {
        medication: 'Paracetamol',
        dosage: '500mg',
        frequency: 'PRN q6h',
        instructions: 'Take after meals if fever > 38C',
      },
    ],
    diagnostic_tests_ordered: ['Malaria RDT', 'CBC'],
    patient_education: 'Maintain oral hydration.',
    follow_up: 'Return in 48 hours or earlier if red flags develop.',
  },
  billing_suggestions: {
    icd_10_codes: [{ code: 'R50.9', description: 'Fever, unspecified', confidence: 'Medium' }],
    cpt_codes: [{ code: '99213', description: 'Office outpatient visit', rationale: 'Low complexity acute visit' }],
  },
  safety_alerts: [],
  meta: {
    uncertainty_flagged: true,
    time_saved_estimate_minutes: 10,
  },
  workflow_status: 'draft',
  version: 1,
  evidence_spans: [
    {
      claim: 'Fever for 3 days',
      label: 'SUPPORTED',
      section: 'Subjective',
      transcriptQuote: 'I have had high fever and chills for 3 days.',
    },
    {
      claim: 'Patient has diabetes',
      label: 'CONTRADICTED',
      section: 'Subjective',
      transcriptQuote: 'No chronic illness or diabetes history.',
    },
    {
      claim: 'Platelet count 180k',
      label: 'NOT_ESTABLISHED',
      section: 'Objective',
      reason: 'Lab value not mentioned in transcript.',
    },
  ],
};

describe('Online Clinical Safety, Evidence & Approval Workflow Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('does not persist patient encounters or PHI in localStorage', async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => draftNoteFixture,
    } as Response);

    render(<App />);
    fireEvent.click(screen.getAllByRole('button', { name: /Launch Workstation/i })[0]);
    fireEvent.click(screen.getByRole('button', { name: /Generate SOAP Draft/i }));

    await waitFor(() => {
      expect(screen.getByText(/Structured SOAP Note Workspace/i)).toBeInTheDocument();
    });

    const encounterStorageCalls = setItemSpy.mock.calls.filter(([key]) =>
      key.toLowerCase().includes('encounter')
    );
    expect(encounterStorageCalls).toHaveLength(0);

    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');
    expect(appSource).not.toContain('medscribe_lite_encounters_v1');
  });

  it('labels generated SOAP note honestly as AI Draft and hides Approve for CHW role', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => draftNoteFixture,
    } as Response);

    render(<App />);
    fireEvent.click(screen.getAllByRole('button', { name: /Launch Workstation/i })[0]);
    fireEvent.click(screen.getByRole('button', { name: /Generate SOAP Draft/i }));

    await waitFor(() => {
      expect(screen.getByText('AI Draft')).toBeInTheDocument();
    });
    expect(screen.queryByText(/^Verified$/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Doctor Approve/i })).toBeInTheDocument();

    // Switch role to CHW -> Doctor Approve button must be role-gated off
    const roleSelect = screen.getByLabelText('Active User Role');
    fireEvent.change(roleSelect, { target: { value: 'chw' } });
    expect(screen.queryByRole('button', { name: /Doctor Approve/i })).not.toBeInTheDocument();
  });

  it('displays Verify before billing warning and allows removing suggested billing codes', () => {
    const onUpdateBilling = vi.fn();
    render(
      <LanguageProvider>
        <BillingCodingPanel
          billingSuggestions={draftNoteFixture.billing_suggestions}
          onUpdateBilling={onUpdateBilling}
        />
      </LanguageProvider>
    );

    expect(screen.getByText(/Verify before billing/i)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Remove R50.9'));
    expect(onUpdateBilling).toHaveBeenCalledWith(
      expect.objectContaining({ icd_10_codes: [] })
    );
  });

  it('renders Evidence & Claims verification labels cleanly (SUPPORTED / CONTRADICTED / NOT_ESTABLISHED)', () => {
    render(<EvidenceTab evidenceSpans={draftNoteFixture.evidence_spans} />);
    expect(screen.getByText(/1 SUPPORTED/)).toBeInTheDocument();
    expect(screen.getByText(/1 NOT_ESTABLISHED/)).toBeInTheDocument();
    expect(screen.getByText(/1 CONTRADICTED/)).toBeInTheDocument();
    expect(screen.getByText('Fever for 3 days')).toBeInTheDocument();
  });

  it('shows Raw vs Normalized ASR comparison panel and manual review warning when uncertain spans exist', () => {
    const onChangeTranscript = vi.fn();
    render(
      <LanguageProvider>
        <TranscriptInput
          transcript="bukhar teen din se hai"
          onChangeTranscript={onChangeTranscript}
          onSelectScenario={vi.fn()}
          onGenerateSOAP={vi.fn()}
          isGenerating={false}
          asrComparison={{
            rawText: 'bukhar teen din se hai PCM 500',
            normalizedText: 'Fever for 3 days, Paracetamol 500mg',
            language: 'hi-en',
            script: 'Latin',
            uncertainSpans: [{ text: 'PCM 500', start: 23, end: 30, reason: 'Abbreviation needs confirmation' }],
            warnings: ['Code-switched dosage abbreviation'],
            manualReviewRequired: true,
          }}
        />
      </LanguageProvider>
    );

    expect(screen.getByText(/ASR Transcript Preview/i)).toBeInTheDocument();
    expect(screen.getByText(/Manual review required/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Use Normalized Text/i }));
    expect(onChangeTranscript).toHaveBeenCalledWith('Fever for 3 days, Paracetamol 500mg');
  });

  it('binds FHIR Composition status to preliminary for draft and final for approved without undefined duration bug', () => {
    const draftBundle = exportToFHIRBundle({ name: 'Asha Devi', age: 32, sex: 'Female' }, draftNoteFixture);
    const draftComp = draftBundle.entry.find((e) => e.resource.resourceType === 'Composition')?.resource;
    const medReq = draftBundle.entry.find((e) => e.resource.resourceType === 'MedicationRequest')?.resource;

    expect(draftComp?.status).toBe('preliminary');
    expect(medReq?.dosageInstruction?.[0]?.text).not.toContain('undefined');

    const approvedBundle = exportToFHIRBundle(
      { name: 'Asha Devi', age: 32, sex: 'Female' },
      { ...draftNoteFixture, workflow_status: 'approved' }
    );
    const approvedComp = approvedBundle.entry.find((e) => e.resource.resourceType === 'Composition')?.resource;
    expect(approvedComp?.status).toBe('final');
  });
});
