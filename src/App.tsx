import React, { useState, useEffect } from 'react';
import { AnimatePresence } from 'motion/react';
import { Header } from './components/Header';
import { LandingPage } from './components/LandingPage';
import { PatientForm } from './components/PatientForm';
import { TranscriptInput } from './components/TranscriptInput';
import { SOAPNoteView } from './components/SOAPNoteView';
import { SafetyAlertsPanel } from './components/SafetyAlertsPanel';
import { BillingCodingPanel } from './components/BillingCodingPanel';
import { PrintPrescriptionModal } from './components/PrintPrescriptionModal';
import { EncounterHistoryModal } from './components/EncounterHistoryModal';
import { ClinicAnalyticsModal } from './components/ClinicAnalyticsModal';
import { AuthModal } from './components/AuthModal';
import { SAMPLE_SCENARIOS } from './data/sampleScenarios';
import {
  AuthSession,
  AuthUser,
  PatientInfo,
  SOAPNote,
  EncounterRecord,
  EncounterWorkflowStatus,
  TranscriptComparison,
  UserRole,
} from './types';
import { Sparkles, AlertCircle, RotateCcw, HeartPulse, ShieldCheck } from 'lucide-react';
import { checkDrugInteractions } from './utils/drugInteractionChecker';
import { FHIRExportModal, IECandidateItem } from './components/soap-note';
import { apiClient, ApiError, getAuthToken } from './api/client';
import { useTranslation } from './i18n';

export default function App() {
  const { t } = useTranslation();
  // Navigation view state: 'landing' | 'workstation'
  const [currentView, setCurrentView] = useState<'landing' | 'workstation'>('landing');
  const [userRole, setUserRole] = useState<UserRole>('doctor');
  const [activeEncounterId, setActiveEncounterId] = useState<string | undefined>(undefined);
  const [workflowStatus, setWorkflowStatus] = useState<EncounterWorkflowStatus>('draft');

  // Default patient info
  const defaultPatientInfo: PatientInfo = {
    name: 'Kwame Mensah',
    age: 28,
    sex: 'Male',
    medicalHistory: 'No chronic illness. Prior episode of malaria 2 years ago.',
    currentMedications: 'Paracetamol 500mg PRN',
    knownAllergies: 'NKDA',
    encounterType: 'Acute Unscheduled Visit',
    clinicLocation: 'Sub-District Health Center',
  };

  const [patientInfo, setPatientInfo] = useState<PatientInfo>(defaultPatientInfo);
  const [transcript, setTranscript] = useState<string>(SAMPLE_SCENARIOS[0].transcript);
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>(SAMPLE_SCENARIOS[0].id);

  const [soapNote, setSoapNote] = useState<SOAPNote | null>(null);
  const [asrComparison, setAsrComparison] = useState<TranscriptComparison | null>(null);
  const [isTranscribing, setIsTranscribing] = useState<boolean>(false);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [extractedCandidates, setExtractedCandidates] = useState<IECandidateItem[]>([]);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [lastAudioSubmission, setLastAudioSubmission] = useState<{ base64: string; mimeType: string } | undefined>(undefined);
  const [lastTranscribePayload, setLastTranscribePayload] = useState<{ file?: File; base64: string; mimeType: string } | undefined>(undefined);
  const [lastFailedAction, setLastFailedAction] = useState<'generate' | 'transcribe' | null>(null);

  // Modals state
  const [activeModal, setActiveModal] = useState<'history' | 'analytics' | 'print' | 'fhir' | 'auth' | null>(null);

  // Server-backed encounter list (no patient PHI persisted in localStorage)
  const [encounters, setEncounters] = useState<EncounterRecord[]>([]);

  useEffect(() => {
    const hasSessionToken = Boolean(getAuthToken());
    if (!hasSessionToken) return;

    let mounted = true;
    apiClient
      .listEncounters()
      .then((records) => {
        if (mounted && Array.isArray(records)) {
          setEncounters(records);
        }
      })
      .catch(() => {
        // Standalone session without active authenticated backend starts empty
      });
    return () => {
      mounted = false;
    };
  }, [activeModal]);

  const handleSignInSuccess = async (session: AuthSession) => {
    setAuthUser(session.user);
    setUserRole(session.user.role);
    setStatusNotice(`Signed in as ${session.user.name} (${session.user.role}).`);
    try {
      const records = await apiClient.listEncounters();
      if (Array.isArray(records)) setEncounters(records);
    } catch {
      // List refreshes on modal open if needed
    }
  };

  const handleSignOut = async () => {
    await apiClient.logout();
    setAuthUser(null);
    setEncounters([]);
    setActiveEncounterId(undefined);
    setStatusNotice('Signed out cleanly. In-memory session cleared.');
  };

  // Load a sample scenario
  const handleSelectScenario = (scenarioId: string) => {
    const scenario = SAMPLE_SCENARIOS.find((s) => s.id === scenarioId);
    if (!scenario) return;

    setSelectedScenarioId(scenario.id);
    setPatientInfo(scenario.patientInfo);
    setTranscript(scenario.transcript);
    setAsrComparison(null);
    setActiveEncounterId(undefined);
    setErrorMessage(null);
    setStatusNotice(null);
  };

  // Reset Form
  const handleResetForm = () => {
    setPatientInfo({
      name: '',
      age: '',
      sex: 'Male',
      medicalHistory: '',
      currentMedications: '',
      knownAllergies: 'NKDA',
      encounterType: 'Primary Care Consultation',
      clinicLocation: 'Primary Care Clinic',
    });
    setTranscript('');
    setSelectedScenarioId('');
    setSoapNote(null);
    setAsrComparison(null);
    setExtractedCandidates([]);
    setActiveEncounterId(undefined);
    setWorkflowStatus('draft');
    setErrorMessage(null);
    setStatusNotice(null);
    setLastAudioSubmission(undefined);
    setLastTranscribePayload(undefined);
    setLastFailedAction(null);
  };

  // Transcribe audio via online ASR service (always sends JSON + base64)
  const handleTranscribeAudioFile = async (payload: { file?: File; base64: string; mimeType: string }) => {
    setIsTranscribing(true);
    setErrorMessage(null);
    setLastTranscribePayload(payload);
    setLastFailedAction(null);
    try {
      const result = await apiClient.transcribeAudio({
        encounterId: activeEncounterId,
        file: payload.file,
        audioBase64: payload.base64,
        audioMimeType: payload.mimeType,
      });
      setAsrComparison(result);
      if (result.rawText) {
        setTranscript(result.rawText);
      }
      setStatusNotice('Audio transcribed. Please review raw vs. normalized text before generating SOAP draft.');
    } catch (err) {
      setLastFailedAction('transcribe');
      setErrorMessage(
        err instanceof ApiError
          ? err.message
          : 'Unable to transcribe audio via the online ASR service. Please check your connection and try again.'
      );
    } finally {
      setIsTranscribing(false);
    }
  };

  // Clinical IE Extraction + Evidence Verification against consultation transcript
  const handleVerifyClaims = async (targetNote = soapNote) => {
    if (!targetNote || !transcript.trim()) return;
    setIsVerifying(true);
    setErrorMessage(null);
    try {
      const [ieRes, verifyRes] = await Promise.all([
        apiClient.extractIE({
          encounterId: activeEncounterId,
          transcript,
          languageCode: asrComparison?.language,
        }),
        apiClient.verifyClaims({
          encounterId: activeEncounterId,
          transcript,
          transcriptId: asrComparison?.id,
          soapNote: targetNote,
          patientInfo,
        }),
      ]);

      const rawCandidates = [
        ...(Array.isArray(ieRes?.candidates) ? ieRes.candidates : []),
        ...(Array.isArray(ieRes?.entities) ? ieRes.entities : []),
      ] as IECandidateItem[];
      setExtractedCandidates(rawCandidates);

      const serverAlerts = Array.isArray(verifyRes.safetyAlerts)
        ? verifyRes.safetyAlerts.map((a) => ({
            type: String(a.alertType ?? a.type ?? 'Clinical Safety'),
            severity: (a.severity === 'High' || a.severity === 'Medium' || a.severity === 'Low'
              ? a.severity
              : 'Medium') as 'High' | 'Medium' | 'Low',
            message: String(a.message ?? ''),
          }))
        : [];
      const combinedAlerts = [...(targetNote.safety_alerts || [])];
      serverAlerts.forEach((a) => {
        if (a.message && !combinedAlerts.some((existing) => existing.message === a.message)) {
          combinedAlerts.push(a);
        }
      });

      setSoapNote({
        ...targetNote,
        evidence_spans: verifyRes.evidenceSpans,
        safety_alerts: combinedAlerts,
      });
      setStatusNotice('Clinical extraction and transcript verification completed.');
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError
          ? err.message
          : 'Unable to verify claims against transcript right now.'
      );
    } finally {
      setIsVerifying(false);
    }
  };

  // Generate SOAP Draft via online API
  const handleGenerateSOAP = async (audioData?: { base64: string; mimeType: string }) => {
    setIsGenerating(true);
    setErrorMessage(null);
    setStatusNotice(null);
    setSoapNote(null);
    setExtractedCandidates([]);
    setLastAudioSubmission(audioData);
    setLastFailedAction(null);

    try {
      const generatedData = await apiClient.generateSOAP({
        encounterId: activeEncounterId,
        patientInfo,
        transcript,
        transcriptId: asrComparison?.id,
        audioBase64: audioData?.base64,
        audioMimeType: audioData?.mimeType,
        useV1Pipeline: Boolean(getAuthToken()),
      });

      const nextStatus: EncounterWorkflowStatus = generatedData.workflow_status || 'draft';
      const draftNote: SOAPNote = {
        ...generatedData,
        workflow_status: nextStatus,
        version: generatedData.version ?? 1,
      };
      setSoapNote(draftNote);
      setWorkflowStatus(nextStatus);
      if (generatedData.transcript_comparison) {
        setAsrComparison(generatedData.transcript_comparison);
      }

      setTimeout(() => {
        const soapElem = document.getElementById('soap-result-anchor');
        if (soapElem) {
          soapElem.scrollIntoView({ behavior: 'smooth' });
        }
      }, 150);
    } catch (err) {
      setLastFailedAction('generate');
      if (
        err instanceof ApiError &&
        (err.status === 401 || err.status === 403 || err.status === 409 || err.status === 413 || err.status === 422 || err.status === 408)
      ) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage(
          'Unable to generate SOAP draft from the online clinical service. Your transcript and patient details have been preserved—please check your connection and try again.'
        );
      }
    } finally {
      setIsGenerating(false);
    }
  };

  // Save current encounter draft version to server-backed history
  const handleSaveEncounter = async () => {
    if (!soapNote) return;
    setErrorMessage(null);

    try {
      let targetEncounterId = activeEncounterId;
      let savedRecord: EncounterRecord;

      if (!targetEncounterId) {
        savedRecord = await apiClient.createEncounter({
          patientId: patientInfo.id,
          patientInfo,
          transcript,
          encounterType: patientInfo.encounterType,
        });
        targetEncounterId = savedRecord.id;
        setActiveEncounterId(targetEncounterId);
        if (savedRecord.patientId && savedRecord.patientId !== patientInfo.id) {
          setPatientInfo((prev) => ({ ...prev, id: savedRecord.patientId }));
        }
      }

      const savedVersion = await apiClient.saveVersion(targetEncounterId, {
        soapNote: {
          ...soapNote,
          workflow_status: workflowStatus,
        },
        status: workflowStatus,
      });

      const updatedNote: SOAPNote = {
        ...soapNote,
        workflow_status: savedVersion.status || workflowStatus,
        version: savedVersion.version ?? soapNote.version ?? 1,
        version_id: savedVersion.versionId,
        content_hash: savedVersion.hash ?? soapNote.content_hash,
      };
      setSoapNote(updatedNote);

      const recordToAdd: EncounterRecord = {
        id: targetEncounterId,
        timestamp: new Date().toISOString(),
        patientInfo,
        transcript,
        soapNote: updatedNote,
        status: updatedNote.workflow_status || 'draft',
        versionId: updatedNote.version_id,
        contentHash: updatedNote.content_hash,
      };
      setEncounters((prev) => [recordToAdd, ...prev.filter((e) => e.id !== recordToAdd.id)]);
      setStatusNotice('Encounter version saved to server.');
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMessage(err.message);
        return;
      }
      setErrorMessage('Unable to sync encounter to the server right now. Draft remains open on screen.');
    }
  };

  const handleSubmitForReview = async () => {
    if (!soapNote) return;
    setErrorMessage(null);

    if (activeEncounterId && soapNote.version_id) {
      try {
        const updated = await apiClient.submitForReview(activeEncounterId, soapNote.version_id);
        setWorkflowStatus('in_review');
        const nextNote: SOAPNote = {
          ...soapNote,
          workflow_status: 'in_review',
          version: updated.version ?? soapNote.version,
          version_id: updated.versionId || soapNote.version_id,
          content_hash: updated.hash || soapNote.content_hash,
        };
        setSoapNote(nextNote);
        setEncounters((prev) =>
          prev.map((e) =>
            e.id === activeEncounterId ? { ...e, status: 'in_review', soapNote: nextNote } : e
          )
        );
        setStatusNotice('Encounter draft submitted for clinician review.');
        return;
      } catch (err) {
        setErrorMessage(
          err instanceof ApiError ? err.message : 'Unable to submit version for review.'
        );
        return;
      }
    }

    setWorkflowStatus('in_review');
    setSoapNote({ ...soapNote, workflow_status: 'in_review' });
    setStatusNotice('Encounter draft submitted for clinician review.');
  };

  const handleApproveNote = async () => {
    if (!soapNote) return;
    if (userRole !== 'doctor') {
      setErrorMessage('Only a licensed doctor can approve a clinical note.');
      return;
    }

    if (activeEncounterId) {
      if (!soapNote.version_id || !soapNote.content_hash) {
        setErrorMessage('Save the encounter draft to the server before recording doctor approval.');
        return;
      }
      try {
        const approvedVersion = await apiClient.approveEncounter(activeEncounterId, {
          noteVersionId: soapNote.version_id,
          contentHash: soapNote.content_hash,
        });
        const nextNote: SOAPNote = {
          ...soapNote,
          workflow_status: 'approved',
          version: approvedVersion.version ?? soapNote.version,
          version_id: approvedVersion.versionId || soapNote.version_id,
          content_hash: approvedVersion.hash || soapNote.content_hash,
        };
        setWorkflowStatus('approved');
        setSoapNote(nextNote);
        setEncounters((prev) =>
          prev.map((e) =>
            e.id === activeEncounterId
              ? {
                  ...e,
                  status: 'approved',
                  versionId: nextNote.version_id,
                  contentHash: nextNote.content_hash,
                  soapNote: nextNote,
                }
              : e
          )
        );
        setStatusNotice('Clinical note approved and locked as finalized version.');
        return;
      } catch (err) {
        setErrorMessage(
          err instanceof ApiError
            ? err.message
            : 'Failed to record server approval. Check clinician credentials.'
        );
        return;
      }
    }

    setWorkflowStatus('approved');
    setSoapNote({ ...soapNote, workflow_status: 'approved' });
    setStatusNotice('Clinical note approved and locked as finalized version.');
  };

  const handleRejectNote = async () => {
    if (!soapNote) return;
    if (userRole !== 'doctor') {
      setErrorMessage('Only a licensed doctor can return an encounter for correction.');
      return;
    }

    if (activeEncounterId) {
      if (!soapNote.version_id || !soapNote.content_hash) {
        setErrorMessage('Save the encounter draft to the server before returning it for correction.');
        return;
      }
      try {
        const rejectedVersion = await apiClient.rejectEncounter(activeEncounterId, {
          reason: 'Returned by reviewing clinician for transcript/claim correction.',
          noteVersionId: soapNote.version_id,
          contentHash: soapNote.content_hash,
        });
        const nextNote: SOAPNote = {
          ...soapNote,
          workflow_status: 'rejected',
          version: rejectedVersion.version ?? soapNote.version,
          version_id: rejectedVersion.versionId || soapNote.version_id,
          content_hash: rejectedVersion.hash || soapNote.content_hash,
        };
        setWorkflowStatus('rejected');
        setSoapNote(nextNote);
        setEncounters((prev) =>
          prev.map((e) =>
            e.id === activeEncounterId ? { ...e, status: 'rejected', soapNote: nextNote } : e
          )
        );
        setStatusNotice('Encounter returned for correction.');
        return;
      } catch (err) {
        setErrorMessage(
          err instanceof ApiError
            ? err.message
            : 'Failed to record return for correction on server.'
        );
        return;
      }
    }

    setWorkflowStatus('rejected');
    setSoapNote({ ...soapNote, workflow_status: 'rejected' });
    setStatusNotice('Encounter returned for correction.');
  };

  const handleOpenFHIR = () => {
    if (!soapNote) return;
    if (workflowStatus !== 'approved' && soapNote.workflow_status !== 'approved') {
      setErrorMessage('FHIR R4 export is blocked until a licensed doctor explicitly approves this note version.');
      return;
    }
    setActiveModal('fhir');
  };

  // Load an existing encounter from server history
  const handleLoadEncounterFromHistory = async (record: EncounterRecord) => {
    setActiveModal(null);
    setErrorMessage(null);
    if (getAuthToken() && record.id) {
      try {
        const fresh = await apiClient.getEncounter(record.id);
        setActiveEncounterId(fresh.id);
        setPatientInfo(fresh.patientInfo);
        setTranscript(fresh.transcript);
        setSoapNote(fresh.soapNote);
        setWorkflowStatus(fresh.soapNote?.workflow_status || (fresh.status as EncounterWorkflowStatus) || 'draft');
        return;
      } catch {
        // Fallback to list record if fetch fails
      }
    }
    setActiveEncounterId(record.id);
    setPatientInfo(record.patientInfo);
    setTranscript(record.transcript);
    setSoapNote(record.soapNote);
    setWorkflowStatus(record.soapNote?.workflow_status || (record.status as EncounterWorkflowStatus) || 'draft');
  };

  // Delete an encounter from server history (never swallow governance 409 errors)
  const handleDeleteEncounter = async (id: string) => {
    setErrorMessage(null);
    if (getAuthToken()) {
      try {
        await apiClient.deleteEncounter(id);
      } catch (err) {
        if (err instanceof ApiError) {
          setErrorMessage(err.message);
          return;
        }
        setErrorMessage('Unable to delete encounter on server.');
        return;
      }
    }
    setEncounters((prev) => prev.filter((e) => e.id !== id));
  };

  // Clear local view cache (does not store PHI in localStorage)
  const handleClearAllEncounters = () => {
    setEncounters([]);
  };

  if (currentView === 'landing') {
    return <LandingPage onLaunchWorkstation={() => setCurrentView('workstation')} />;
  }

  return (
    <div id="app-root" className="min-h-screen bg-slate-50 text-slate-900 flex flex-col font-sans selection:bg-blue-600 selection:text-white">
      {/* Top Navigation Bar */}
      <Header
        onOpenHistory={() => setActiveModal('history')}
        onOpenAnalytics={() => setActiveModal('analytics')}
        onSelectSampleScenario={() => {
          handleSelectScenario(SAMPLE_SCENARIOS[0].id);
        }}
        onNavigateToLanding={() => setCurrentView('landing')}
        onOpenSignIn={() => setActiveModal('auth')}
        onSignOut={handleSignOut}
        authUser={authUser}
        totalEncountersCount={encounters.length}
        safetyAlertsCount={soapNote?.safety_alerts?.length || 0}
      />

      {/* Main Workspace Body */}
      <main id="main-content" className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Banner / Low Resource Primary Care Intro + Active Clinician Role Selector */}
        <div id="intro-banner" className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <span className="w-2.5 h-2.5 rounded-full bg-blue-600 animate-pulse"></span>
              <h2 className="font-bold text-base text-slate-800 tracking-tight">{t.banner.title}</h2>
            </div>
            <p className="text-xs text-slate-500 max-w-2xl leading-relaxed">
              {t.banner.subtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center space-x-2 text-xs font-semibold text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5">
              <span>Role:</span>
              <select
                aria-label="Active User Role"
                value={userRole}
                onChange={(e) => setUserRole(e.target.value as UserRole)}
                className="bg-transparent text-slate-800 font-bold focus:outline-none"
              >
                <option value="doctor">Doctor</option>
                <option value="nurse">Nurse</option>
                <option value="chw">CHW</option>
                <option value="admin">Admin</option>
              </select>
            </label>

            <div className="flex items-center space-x-2 text-xs text-blue-700 bg-blue-50 px-3 py-2 rounded-xl border border-blue-100 font-semibold">
              <HeartPulse className="w-4 h-4 text-blue-600 shrink-0" />
              <span>{t.banner.guardrails}</span>
            </div>
          </div>
        </div>

        {/* Status Confirmation Banner */}
        {statusNotice && (
          <div id="status-banner" className="bg-emerald-50 border border-emerald-200 text-emerald-900 p-3.5 rounded-2xl text-xs flex items-center justify-between gap-3">
            <div className="flex items-center space-x-2 font-semibold">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{statusNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              className="text-emerald-700 font-bold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Error Alert Message */}
        {errorMessage && (
          <div id="error-banner" role="alert" className="bg-red-50 border border-red-200 text-red-800 p-4 rounded-2xl text-xs flex flex-wrap items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center space-x-2">
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0" />
              <span className="font-medium">{errorMessage}</span>
            </div>
            <div className="flex items-center space-x-3">
              <button
                id="btn-retry-generate"
                type="button"
                disabled={isGenerating || isTranscribing}
                onClick={() => {
                  if (lastFailedAction === 'transcribe' && lastTranscribePayload) {
                    void handleTranscribeAudioFile(lastTranscribePayload);
                  } else {
                    void handleGenerateSOAP(lastAudioSubmission);
                  }
                }}
                className="inline-flex items-center space-x-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-bold px-3 py-1.5 rounded-xl transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                className="text-red-700 hover:text-red-900 font-bold cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Top Grid: Patient Information Form */}
        <PatientForm
          patientInfo={patientInfo}
          onChange={setPatientInfo}
          onReset={handleResetForm}
        />

        {/* Transcript Input Workspace */}
        <TranscriptInput
          transcript={transcript}
          onChangeTranscript={setTranscript}
          onSelectScenario={handleSelectScenario}
          onGenerateSOAP={handleGenerateSOAP}
          onTranscribeAudioFile={handleTranscribeAudioFile}
          onAudioValidationError={(msg) => setErrorMessage(msg)}
          asrComparison={asrComparison}
          isTranscribing={isTranscribing}
          isGenerating={isGenerating}
          selectedScenarioId={selectedScenarioId}
        />

        {/* Anchor point for smooth auto-scroll */}
        <div id="soap-result-anchor"></div>

        {/* SOAP Note Output & Safety Panels */}
        {soapNote || isGenerating ? (
          <div className="space-y-6 pt-2">
            {soapNote && (() => {
              const dbAlerts = checkDrugInteractions(
                soapNote.plan?.prescriptions || [],
                `${patientInfo.currentMedications || ''} ${soapNote.subjective?.current_medications?.join(' ') || ''}`,
                patientInfo.medicalHistory || '',
                `${patientInfo.knownAllergies || ''} ${soapNote.subjective?.allergies?.join(' ') || ''}`
              );

              const existingAlerts = soapNote.safety_alerts || [];
              const combinedAlerts = [...existingAlerts];
              dbAlerts.forEach((dbAlert) => {
                if (!combinedAlerts.some((a) => a.message === dbAlert.message)) {
                  combinedAlerts.push(dbAlert);
                }
              });

              return (
                <SafetyAlertsPanel
                  safetyAlerts={combinedAlerts}
                  meta={soapNote.meta || { uncertainty_flagged: false, time_saved_estimate_minutes: 12 }}
                />
              );
            })()}

            <SOAPNoteView
              soapNote={soapNote}
              isGenerating={isGenerating}
              isVerifying={isVerifying}
              extractedCandidates={extractedCandidates}
              workflowStatus={workflowStatus}
              version={soapNote?.version}
              userRole={userRole}
              onUpdateSOAP={(updated) => setSoapNote(updated)}
              onOpenPrintPrescription={() => setActiveModal('print')}
              onOpenFHIR={handleOpenFHIR}
              onSaveEncounter={handleSaveEncounter}
              onVerifyClaims={() => void handleVerifyClaims()}
              onSubmitForReview={handleSubmitForReview}
              onApproveNote={handleApproveNote}
              onRejectNote={handleRejectNote}
            />

            {soapNote && (
              <BillingCodingPanel
                billingSuggestions={soapNote.billing_suggestions || { icd_10_codes: [], cpt_codes: [] }}
                onUpdateBilling={(updatedBilling) =>
                  setSoapNote({
                    ...soapNote,
                    billing_suggestions: updatedBilling,
                  })
                }
              />
            )}
          </div>
        ) : (
          <div id="empty-state-card" className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3 shadow-xs">
            <div className="w-12 h-12 rounded-2xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center mx-auto">
              <Sparkles className="w-6 h-6" />
            </div>
            <h3 className="font-bold text-slate-800 text-sm">{t.emptyState.title}</h3>
            <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
              {t.emptyState.text}
            </p>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer id="app-footer" className="border-t border-slate-200 bg-white py-4 mt-8 text-xs text-slate-500">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-2">
          <p>© MedScribe Lite • Primary Care AI Clinical Assistant</p>
          <p className="text-[11px] text-slate-400 font-medium">Online Clinical API • Evidence-Gated SOAP Workflow</p>
        </div>
      </footer>

      {/* Modals */}
      <AnimatePresence>
        {activeModal === 'print' && soapNote && (
          <PrintPrescriptionModal
            key="print-modal"
            patientInfo={patientInfo}
            soapNote={soapNote}
            onClose={() => setActiveModal(null)}
          />
        )}

        {activeModal === 'fhir' && soapNote && (
          <FHIRExportModal
            key="fhir-modal"
            patientInfo={patientInfo}
            soapNote={soapNote}
            encounterId={activeEncounterId}
            onClose={() => setActiveModal(null)}
          />
        )}

        {activeModal === 'history' && (
          <EncounterHistoryModal
            key="history-modal"
            encounters={encounters}
            onLoadEncounter={handleLoadEncounterFromHistory}
            onDeleteEncounter={handleDeleteEncounter}
            onClearAll={handleClearAllEncounters}
            onClose={() => setActiveModal(null)}
          />
        )}

        {activeModal === 'analytics' && (
          <ClinicAnalyticsModal
            key="analytics-modal"
            encounters={encounters}
            onClose={() => setActiveModal(null)}
          />
        )}

        {activeModal === 'auth' && (
          <AuthModal
            key="auth-modal"
            onSuccess={handleSignInSuccess}
            onClose={() => setActiveModal(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
