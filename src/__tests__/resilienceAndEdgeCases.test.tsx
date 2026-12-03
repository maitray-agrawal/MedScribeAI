import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { TranscriptInput } from '../components/TranscriptInput';
import { Header } from '../components/Header';
import { exportToFHIRBundle } from '../utils/fhirConverter';
import { checkDrugInteractions } from '../utils/drugInteractionChecker';
import App from '../App';
import { SOAPNote, PatientInfo } from '../types';

const mockSOAPNote: SOAPNote = {
  subjective: {
    chief_complaint: 'Severe headache and high fever',
    history_of_present_illness: 'Patient reports 4 days of throbbing frontal headache.',
    review_of_systems: 'Denies neck stiffness or cough.',
    current_medications: [],
    allergies: ['NKDA'],
  },
  objective: {
    vital_signs: 'BP 118/76, Temp 39.1C, HR 92',
    physical_exam: 'Alert, febrile, no meningeal signs.',
    labs_and_imaging: 'None',
  },
  assessment: {
    primary_diagnosis: 'Acute Febrile Syndrome',
    differential_diagnoses: ['Malaria', 'Dengue'],
    clinical_summary: 'Evaluation indicates uncomplicated acute febrile illness.',
  },
  plan: {
    prescriptions: [
      { medication: 'Paracetamol', dosage: '500mg', frequency: 'QDS', duration: '5 days', instructions: 'Take after meals' },
    ],
    diagnostic_tests_ordered: [],
    patient_education: 'Hydrate well and rest.',
    follow_up: 'Return if fever exceeds 39.5C or new symptoms appear.',
  },
  billing_suggestions: {
    icd_10_codes: [{ code: 'R50.9', description: 'Fever, unspecified', confidence: 'Medium' }],
    cpt_codes: [{ code: '99213', description: 'Outpatient visit', rationale: 'Acute febrile evaluation' }],
  },
  safety_alerts: [],
  meta: {
    uncertainty_flagged: false,
    time_saved_estimate_minutes: 12,
  },
};

function launchWorkstationAndEnterManualConsultation(manualTranscript: string, patientName = 'Manual Test Patient') {
  render(<App />);

  const launchBtn = screen.getAllByRole('button', { name: /Launch Workstation/i })[0];
  fireEvent.click(launchBtn);

  const nameInput = screen.getByLabelText(/Patient Name/i) as HTMLInputElement;
  fireEvent.change(nameInput, { target: { value: patientName } });

  const transcriptTextarea = screen.getByPlaceholderText(/Type, paste, or dictate doctor-patient conversation here/i) as HTMLTextAreaElement;
  fireEvent.change(transcriptTextarea, { target: { value: manualTranscript } });

  return { nameInput, transcriptTextarea };
}

describe('Clinical AI Resilience & Online-Only Edge-Case Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  /* ========================================================================
   * 1. Online API Success, Failure, Retry & Transcript Preservation
   * ======================================================================== */
  describe('1. Online API Consultation Workflow & Failure Handling', () => {
    it('displays generated SOAP note and allows editing on API success (Test 1)', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => mockSOAPNote,
      } as Response);

      const manualTranscript = 'Doctor: How long have you had this fever? Patient: Four days with severe headache.';
      launchWorkstationAndEnterManualConsultation(manualTranscript);

      const generateBtn = screen.getByRole('button', { name: /Generate Bento SOAP Note/i });
      fireEvent.click(generateBtn);

      await waitFor(() => {
        expect(screen.getByText(/Structured SOAP Note Workspace/i)).toBeInTheDocument();
        expect(screen.getByText('Acute Febrile Syndrome')).toBeInTheDocument();
      });

      // Verify resulting SOAP note remains editable
      fireEvent.click(screen.getByRole('button', { name: /Edit Note/i }));
      const diagnosisInput = screen.getByDisplayValue('Acute Febrile Syndrome') as HTMLInputElement;
      fireEvent.change(diagnosisInput, { target: { value: 'Acute Febrile Syndrome - Reviewed' } });
      fireEvent.click(screen.getByRole('button', { name: /Done Editing/i }));

      expect(screen.getByText('Acute Febrile Syndrome - Reviewed')).toBeInTheDocument();
    });

    it('shows retryable error, preserves transcript & patient info, and fabricates no SOAP note on HTTP 500 error (Test 2a)', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ error: 'Internal Server Error: Gemini API quota exceeded', details: 'SECRET_STACK_TRACE' }),
      } as Response);

      const manualTranscript = 'Patient has 3 days of cough and mild fever without shortness of breath.';
      const { nameInput, transcriptTextarea } = launchWorkstationAndEnterManualConsultation(manualTranscript, 'Asha Verma');

      fireEvent.click(screen.getByRole('button', { name: /Generate Bento SOAP Note/i }));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
      });

      // Transcript and patient info preserved
      expect(transcriptTextarea.value).toBe(manualTranscript);
      expect(nameInput.value).toBe('Asha Verma');

      // No SOAP note fabricated and no raw internal server error details leaked
      expect(screen.queryByText(/Structured SOAP Note Workspace/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/SECRET_STACK_TRACE/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Offline Local Clinical Engine/i)).not.toBeInTheDocument();
    });

    it('shows retryable error, preserves transcript, and fabricates no SOAP note on network failure (Test 2b)', async () => {
      vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch (Network Error)'));

      const manualTranscript = 'Patient presents with ankle sprain after twisting foot yesterday.';
      const { transcriptTextarea } = launchWorkstationAndEnterManualConsultation(manualTranscript);

      fireEvent.click(screen.getByRole('button', { name: /Generate Bento SOAP Note/i }));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
      });

      expect(transcriptTextarea.value).toBe(manualTranscript);
      expect(screen.queryByText(/Structured SOAP Note Workspace/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Failed to fetch/i)).not.toBeInTheDocument();
    });

    it('retries after API failure and renders SOAP note when subsequent API call succeeds (Test 3)', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValueOnce(new TypeError('Network unavailable'))
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => mockSOAPNote,
        } as Response);

      const manualTranscript = 'Doctor: Any chills? Patient: Yes, chills and frontal headache for 4 days.';
      const { transcriptTextarea } = launchWorkstationAndEnterManualConsultation(manualTranscript);

      // First attempt fails
      fireEvent.click(screen.getByRole('button', { name: /Generate Bento SOAP Note/i }));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
      });
      expect(screen.queryByText(/Structured SOAP Note Workspace/i)).not.toBeInTheDocument();
      expect(transcriptTextarea.value).toBe(manualTranscript);

      // Retry succeeds
      fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

      await waitFor(() => {
        expect(screen.getByText(/Structured SOAP Note Workspace/i)).toBeInTheDocument();
        expect(screen.getByText('Acute Febrile Syndrome')).toBeInTheDocument();
      });

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('preserves uploaded audio submission on failure and retries with the same audio payload (Audio Workflow)', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce({
          ok: false,
          status: 503,
          json: async () => ({ error: 'Service unavailable' }),
        } as Response)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => mockSOAPNote,
        } as Response);

      // Mock FileReader with a proper constructor class for Vitest v4
      class MockFileReader {
        result = 'data:audio/webm;base64,UklGRg==';
        onload: null | (() => void) = null;
        readAsDataURL() {
          if (this.onload) this.onload();
        }
      }
      vi.stubGlobal('FileReader', MockFileReader);
      if (!URL.createObjectURL) {
        URL.createObjectURL = vi.fn(() => 'blob:mock-audio');
      } else {
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-audio');
      }

      render(<App />);
      fireEvent.click(screen.getAllByRole('button', { name: /Launch Workstation/i })[0]);

      // Clear transcript so submission uses uploaded audio
      const transcriptTextarea = screen.getByPlaceholderText(/Type, paste, or dictate doctor-patient conversation here/i);
      fireEvent.change(transcriptTextarea, { target: { value: '' } });

      const fileInput = document.querySelector('input[type="file"][accept="audio/*"]') as HTMLInputElement;
      const audioFile = new File(['dummy-audio'], 'visit.webm', { type: 'audio/webm' });
      fireEvent.change(fileInput, { target: { files: [audioFile] } });

      expect(screen.getByText('visit.webm')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Generate Bento SOAP Note/i }));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
      });
      // Audio preview remains intact and no local SOAP note fabricated
      expect(screen.getByText('visit.webm')).toBeInTheDocument();
      expect(screen.queryByText(/Structured SOAP Note Workspace/i)).not.toBeInTheDocument();

      // Retry sends the same audioBase64 payload and succeeds
      fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

      await waitFor(() => {
        expect(screen.getByText(/Structured SOAP Note Workspace/i)).toBeInTheDocument();
      });

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      const retryBody = JSON.parse((fetchSpy.mock.calls[1][1] as RequestInit).body as string);
      expect(retryBody.audioBase64).toBe('UklGRg==');
      expect(retryBody.audioMimeType).toBe('audio/webm');
    });
  });

  /* ========================================================================
   * 2. No Offline Dependency Verification
   * ======================================================================== */
  describe('2. Removal of Offline Clinical Generation Path (Test 4)', () => {
    it('has no offline mode toggle in Header and no offlineLocalEngine module in src/', () => {
      render(
        <Header
          onOpenHistory={vi.fn()}
          onOpenAnalytics={vi.fn()}
          onSelectSampleScenario={vi.fn()}
          totalEncountersCount={0}
          safetyAlertsCount={0}
        />
      );

      expect(screen.queryByText(/Offline Engine Active/i)).not.toBeInTheDocument();
      expect(screen.queryByTitle(/Switch to Local Browser-Only Engine/i)).not.toBeInTheDocument();
      expect(screen.getByText(/Online Clinical API/i)).toBeInTheDocument();

      const offlineEnginePath = path.resolve(process.cwd(), 'src/utils/offlineLocalEngine.ts');
      expect(fs.existsSync(offlineEnginePath)).toBe(false);

      const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');
      expect(appSource).not.toContain('generateOfflineSOAPNote');
      expect(appSource).not.toContain('offlineLocalEngine');
      expect(appSource).not.toContain('isOfflineMode');
    });
  });

  /* ========================================================================
   * 3. Input Edge Cases & Drug Interaction Checker Edge-Case Coverage
   * ======================================================================== */
  describe('3. Transcript Input & Drug Interaction Checker Edge Cases (Test 5)', () => {
    it('disables generate button when transcript is empty and no audio is uploaded', () => {
      const handleGenerate = vi.fn();
      render(
        <TranscriptInput
          transcript=""
          onChangeTranscript={vi.fn()}
          onSelectScenario={vi.fn()}
          onGenerateSOAP={handleGenerate}
          isGenerating={false}
        />
      );

      const generateBtn = screen.getByRole('button', { name: /Generate Bento SOAP Note/i });
      expect(generateBtn).toBeDisabled();

      fireEvent.click(generateBtn);
      expect(handleGenerate).not.toHaveBeenCalled();
    });

    it('handles extremely long transcripts (10,000+ words) gracefully without crashing', () => {
      const repeatedWord = 'patient ';
      const longTranscript = repeatedWord.repeat(10000);

      render(
        <TranscriptInput
          transcript={longTranscript}
          onChangeTranscript={vi.fn()}
          onSelectScenario={vi.fn()}
          onGenerateSOAP={vi.fn()}
          isGenerating={false}
        />
      );

      expect(screen.getByText(/10000 words/i)).toBeInTheDocument();
      const textarea = screen.getByPlaceholderText(/Type, paste, or dictate doctor-patient conversation here/i);
      expect((textarea as HTMLTextAreaElement).value.length).toBeGreaterThan(60000);
    });

    it('returns zero alerts when prescription list is empty', () => {
      const alerts = checkDrugInteractions([], 'Lisinopril', 'Hypertension', 'None');
      expect(alerts).toEqual([]);
    });

    it('detects conflicting duplicate prescription entries in the plan', () => {
      const duplicatePrescriptions = [
        { medication: 'Ibuprofen', dosage: '400mg', frequency: 'TID', duration: '5 days', instructions: '' },
        { medication: 'Ibuprofen', dosage: '400mg', frequency: 'TID', duration: '5 days', instructions: '' },
      ];

      const alerts = checkDrugInteractions(duplicatePrescriptions, '', '', '');
      const duplicateAlert = alerts.find((a) => a.message.includes('DUPLICATE PRESCRIPTION DETECTED'));
      expect(duplicateAlert).toBeDefined();
      expect(duplicateAlert?.severity).toBe('Medium');
    });

    it('flags uncurated medications absent from local database as "not checked"', () => {
      const uncuratedPrescriptions = [
        { medication: 'ExoticDrugXYZ', dosage: '10mg', frequency: 'Daily', duration: '30 days', instructions: '' },
      ];

      const alerts = checkDrugInteractions(uncuratedPrescriptions, '', '', '');
      const uncuratedAlert = alerts.find((a) => a.message.includes('Unchecked Medication'));
      expect(uncuratedAlert).toBeDefined();
      expect(uncuratedAlert?.type).toBe('Missing Info');
      expect(uncuratedAlert?.message).toContain(
        "Unchecked Medication: 'ExoticDrugXYZ' is not present in the curated local interaction database and was not checked."
      );
    });
  });

  /* ========================================================================
   * 4. FHIR Export Robustness
   * ======================================================================== */
  describe('4. FHIR Export Robustness', () => {
    it('produces a valid FHIR Bundle when patient info has missing or empty fields', () => {
      const partialPatientInfo: PatientInfo = {
        name: '',
        age: '',
        sex: 'Male',
      };

      const bundle = exportToFHIRBundle(partialPatientInfo, mockSOAPNote);
      expect(bundle.resourceType).toBe('Bundle');
      expect(bundle.type).toBe('collection');

      const patientResource = bundle.entry.find((e) => e.resource.resourceType === 'Patient')?.resource;
      expect(patientResource).toBeDefined();
      expect(patientResource?.name[0].text).toBe('Anonymous Patient');
      expect(patientResource?.extension[0].valueString).toBe('Unspecified years');
    });

    it('handles null/undefined patient or soapNote objects gracefully without throwing', () => {
      const bundleNull = exportToFHIRBundle(null as any, null as any);
      expect(bundleNull.resourceType).toBe('Bundle');
      expect(bundleNull.entry.length).toBeGreaterThan(0);
    });
  });

  /* ========================================================================
   * 5. Rapid Interactions & Race Conditions
   * ======================================================================== */
  describe('5. UI Race Conditions & Rapid Interactions', () => {
    it('prevents double-submission when generation is already in progress', () => {
      const handleGenerate = vi.fn();
      render(
        <TranscriptInput
          transcript="Patient with fever"
          onChangeTranscript={vi.fn()}
          onSelectScenario={vi.fn()}
          onGenerateSOAP={handleGenerate}
          isGenerating={true}
        />
      );

      const generateBtn = screen.getByRole('button', { name: /Analyzing Clinical Transcript.../i });
      expect(generateBtn).toBeDisabled();

      fireEvent.click(generateBtn);
      expect(handleGenerate).not.toHaveBeenCalled();
    });

    it('handles rapid modal toggles without crashing or throwing state errors', async () => {
      render(<App />);

      const launchBtn = screen.getAllByRole('button', { name: /Launch Workstation/i })[0];
      fireEvent.click(launchBtn);

      const historyBtn = screen.getByTitle(/View Encounters History/i);
      fireEvent.click(historyBtn);
      expect(screen.getByText(/Saved Clinical Encounters History/i)).toBeInTheDocument();

      const closeHistoryBtn = screen.getByLabelText('Close modal');
      fireEvent.click(closeHistoryBtn);

      const analyticsBtn = screen.getByTitle(/Clinic Productivity Metrics/i);
      fireEvent.click(analyticsBtn);
      expect(screen.getByText(/Clinic Documentation & Impact Analytics/i)).toBeInTheDocument();
    });
  });
});
