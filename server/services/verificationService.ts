import { FaithfulnessVerifierAdapter, PatientContextInput } from '../adapters/types';
import { ClinicalStore } from '../db/store';
import {
  EvidenceSpanRecord,
  PrescriptionItem,
  SafetyAlertRecord,
  SOAPNotePayload,
} from '../types/clinical';

export interface CuratedDrugRule {
  id: string;
  drugA: string;
  drugB: string;
  type: 'drug-drug' | 'drug-condition';
  severity: 'High' | 'Medium' | 'Low';
  title: string;
  mechanism: string;
  recommendation: string;
}

export const BACKEND_DRUG_INTERACTION_RULES: CuratedDrugRule[] = [
  {
    id: 'nsaid-antihypertensive',
    drugA: 'ibuprofen|diclofenac|naproxen|indomethacin|meloxicam',
    drugB: 'amlodipine|lisinopril|enalapril|losartan|valsartan|hydrochlorothiazide|atenolol',
    type: 'drug-drug',
    severity: 'High',
    title: 'NSAID + Antihypertensive Interaction',
    mechanism:
      'NSAIDs inhibit renal prostaglandins, causing sodium/water retention and blunting antihypertensive efficacy.',
    recommendation: 'Avoid chronic NSAID use; consider Paracetamol and monitor BP.',
  },
  {
    id: 'nsaid-ckd',
    drugA: 'ibuprofen|diclofenac|naproxen|indomethacin|meloxicam|ketorolac',
    drugB: 'renal|kidney|ckd|nephropathy|creatinine',
    type: 'drug-condition',
    severity: 'High',
    title: 'NSAID Use in Renal Impairment / CKD',
    mechanism: 'NSAIDs decrease renal blood flow and can worsen kidney function.',
    recommendation: 'Avoid NSAIDs in renal impairment.',
  },
  {
    id: 'metformin-ckd',
    drugA: 'metformin',
    drugB: 'renal|kidney|ckd|creatinine|egfr',
    type: 'drug-condition',
    severity: 'High',
    title: 'Metformin Risk in Renal Dysfunction',
    mechanism: 'Reduced renal clearance increases lactic acidosis risk.',
    recommendation: 'Verify eGFR before prescribing; adjust or hold if eGFR < 45/30.',
  },
  {
    id: 'ace-arb-potassium',
    drugA: 'lisinopril|enalapril|ramipril|losartan|valsartan|candesartan',
    drugB: 'spironolactone|eplerenone|potassium',
    type: 'drug-drug',
    severity: 'High',
    title: 'Hyperkalemia Risk with Renin-Angiotensin Blockers',
    mechanism: 'Combined aldosterone suppression increases hyperkalemia risk.',
    recommendation: 'Monitor serum potassium closely.',
  },
  {
    id: 'artemether-qt',
    drugA: 'artemether|coartem|lumefantrine',
    drugB: 'ciprofloxacin|erythromycin|haloperidol|quinine|fluconazole',
    type: 'drug-drug',
    severity: 'Medium',
    title: 'QT Interval Prolongation Risk with Antimalarial',
    mechanism: 'Additive QTc prolongation risk.',
    recommendation: 'Avoid concomitant QTc-prolonging antimicrobials without ECG monitoring.',
  },
  {
    id: 'amoxicillin-allopurinol',
    drugA: 'amoxicillin|ampicillin',
    drugB: 'allopurinol',
    type: 'drug-drug',
    severity: 'Medium',
    title: 'Increased Risk of Cutaneous Rash',
    mechanism: 'Concurrent allopurinol increases maculopapular eruption incidence.',
    recommendation: 'Educate patient on skin reactions or consider alternative antibiotic.',
  },
  {
    id: 'warfarin-nsaid',
    drugA: 'warfarin',
    drugB: 'ibuprofen|diclofenac|aspirin|naproxen',
    type: 'drug-drug',
    severity: 'High',
    title: 'Severe Gastrointestinal Hemorrhage Risk',
    mechanism: 'Combined anticoagulant and gastric mucosal injury elevate bleeding risk.',
    recommendation: 'Avoid concurrent NSAIDs; monitor INR.',
  },
  {
    id: 'ciprofloxacin-antacid',
    drugA: 'ciprofloxacin|levofloxacin',
    drugB: 'antacid|calcium|magnesium|aluminum|iron|zinc',
    type: 'drug-drug',
    severity: 'Medium',
    title: 'Fluoroquinolone Chelation & Reduced Absorption',
    mechanism: 'Multivalent cations reduce fluoroquinolone bioavailability.',
    recommendation: 'Separate administration by 2 hours before or 6 hours after cations.',
  },
  {
    id: 'paracetamol-hepatic',
    drugA: 'paracetamol|acetaminophen',
    drugB: 'alcohol|liver|hepatic|cirrhosis',
    type: 'drug-condition',
    severity: 'Medium',
    title: 'Paracetamol / Acetaminophen Hepatic Precautions',
    mechanism: 'Depleted glutathione increases NAPQI hepatotoxicity risk.',
    recommendation: 'Cap daily dose and monitor hepatic status.',
  },
];

const MISSING_PLACEHOLDER_PATTERNS = [
  /^not documented/i,
  /^not performed/i,
  /^none reviewed/i,
  /^unspecified/i,
  /^nkda$/i,
  /^no known drug allergies/i,
  /^n\/a$/i,
];

function isPlaceholderStatement(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  return MISSING_PLACEHOLDER_PATTERNS.some((re) => re.test(trimmed));
}

function normalizeForMatch(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\s./-]/g, ' ').replace(/\s+/g, ' ').trim();
}

function extractTokens(text: string): string[] {
  const stop = new Set([
    'patient', 'reports', 'states', 'with', 'without', 'for', 'and', 'the', 'has', 'have', 'had',
    'from', 'that', 'this', 'visit', 'during', 'documented', 'none', 'history', 'noted',
  ]);
  return normalizeForMatch(text)
    .split(' ')
    .filter((t) => t.length >= 3 && !stop.has(t));
}

function findBestQuoteInTranscript(
  transcript: string,
  claimText: string
): { quote: string | null; startOffset: number | null; endOffset: number | null } {
  const lowerTranscript = transcript.toLowerCase();
  const normalizedClaim = normalizeForMatch(claimText);
  if (!normalizedClaim) {
    return { quote: null, startOffset: null, endOffset: null };
  }

  // 1. Direct substring match
  const directIdx = lowerTranscript.indexOf(normalizedClaim);
  if (directIdx !== -1) {
    return {
      quote: transcript.slice(directIdx, directIdx + normalizedClaim.length),
      startOffset: directIdx,
      endOffset: directIdx + normalizedClaim.length,
    };
  }

  // 2. Sentence-level token overlap against transcript sentences
  const claimTokens = extractTokens(claimText);
  if (claimTokens.length === 0) {
    return { quote: null, startOffset: null, endOffset: null };
  }

  const sentenceMatches = Array.from(transcript.matchAll(/[^.!?\n]+[.!?\n]?/g));
  let bestSentence: { text: string; start: number; score: number } | null = null;

  for (const m of sentenceMatches) {
    const rawSentence = m[0].trim();
    if (!rawSentence || m.index === undefined) continue;
    const normSentence = normalizeForMatch(rawSentence);
    let hits = 0;
    for (const tok of claimTokens) {
      if (normSentence.includes(tok)) hits += 1;
    }
    const ratio = hits / claimTokens.length;
    if (hits >= 1 && ratio >= 0.4 && (!bestSentence || ratio > bestSentence.score)) {
      bestSentence = { text: rawSentence, start: m.index, score: ratio };
    }
  }

  if (bestSentence) {
    const startOffset = transcript.indexOf(bestSentence.text, bestSentence.start);
    return {
      quote: bestSentence.text,
      startOffset: startOffset >= 0 ? startOffset : bestSentence.start,
      endOffset:
        (startOffset >= 0 ? startOffset : bestSentence.start) + bestSentence.text.length,
    };
  }

  return { quote: null, startOffset: null, endOffset: null };
}

function hasNegationCue(text: string): boolean {
  return /\b(no|not|denies|denied|without|negative for|absent)\b/i.test(text);
}

function extractDosages(text: string): string[] {
  return Array.from(
    text.matchAll(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|units|%)\b/gi),
    (m) => m[0].toLowerCase().replace(/\s+/g, '')
  );
}

export interface ClaimCandidate {
  section: 'S' | 'O' | 'A' | 'P';
  claimPath: string;
  claimText: string;
  epistemicStatus: 'present' | 'absent' | 'uncertain';
  temporality: 'current' | 'past' | 'planned' | 'unknown';
}

export function extractClaimsFromSoapNote(soapNote: SOAPNotePayload): ClaimCandidate[] {
  const claims: ClaimCandidate[] = [];

  const pushIfMeaningful = (
    section: 'S' | 'O' | 'A' | 'P',
    claimPath: string,
    claimText: string | undefined,
    temporality: ClaimCandidate['temporality'] = 'current'
  ) => {
    if (!claimText || isPlaceholderStatement(claimText)) return;
    const trimmed = claimText.trim();
    claims.push({
      section,
      claimPath,
      claimText: trimmed,
      epistemicStatus: hasNegationCue(trimmed) ? 'absent' : 'present',
      temporality,
    });
  };

  pushIfMeaningful('S', 'subjective.chief_complaint', soapNote.subjective.chief_complaint);
  pushIfMeaningful(
    'S',
    'subjective.history_of_present_illness',
    soapNote.subjective.history_of_present_illness
  );
  pushIfMeaningful('O', 'objective.vital_signs', soapNote.objective.vital_signs);
  pushIfMeaningful('O', 'objective.physical_exam', soapNote.objective.physical_exam);
  pushIfMeaningful('O', 'objective.labs_and_imaging', soapNote.objective.labs_and_imaging);
  pushIfMeaningful('A', 'assessment.primary_diagnosis', soapNote.assessment.primary_diagnosis);

  soapNote.plan.prescriptions.forEach((rx, idx) => {
    const rxText = `${rx.medication} ${rx.dosage} ${rx.frequency}`.trim();
    pushIfMeaningful('P', `plan.prescriptions[${idx}]`, rxText, 'planned');
  });

  return claims;
}

export function runDeterministicSafetyEngine(
  prescriptions: PrescriptionItem[],
  patientContext: PatientContextInput
): Array<Omit<SafetyAlertRecord, 'id' | 'soapVersionId' | 'createdAt'>> {
  const alerts: Array<Omit<SafetyAlertRecord, 'id' | 'soapVersionId' | 'createdAt'>> = [];
  const combinedHistory = `${patientContext.currentMedications || ''} ${patientContext.medicalHistory || ''}`.toLowerCase();
  const allergies = (patientContext.knownAllergies || '').toLowerCase();
  const prescribedNames = prescriptions.map((p) => (p.medication || '').trim().toLowerCase());

  // 1. Allergy contraindications
  if (allergies && allergies !== 'nkda' && allergies !== 'none') {
    for (const med of prescribedNames) {
      if (!med) continue;
      if (
        allergies.includes(med) ||
        (med.includes('amoxicillin') && allergies.includes('penicillin'))
      ) {
        alerts.push({
          alertType: 'Allergy Alert',
          severity: 'High',
          message: `CRITICAL ALLERGY CONTRAINDICATION: Prescribed '${med}' conflicts with allergy '${patientContext.knownAllergies}'.`,
          source: 'deterministic',
          acknowledgedBy: null,
          acknowledgedAt: null,
        });
      }
    }
  }

  // 2. Duplicate prescriptions
  const seen = new Set<string>();
  for (const p of prescriptions) {
    const norm = p.medication.trim().toLowerCase();
    if (!norm) continue;
    if (seen.has(norm)) {
      alerts.push({
        alertType: 'Drug Interaction',
        severity: 'Medium',
        message: `DUPLICATE PRESCRIPTION DETECTED: '${p.medication}' appears multiple times in plan.`,
        source: 'deterministic',
        acknowledgedBy: null,
        acknowledgedAt: null,
      });
    } else {
      seen.add(norm);
    }
  }

  // 3. Curated Drug-Drug & Drug-Condition Rules
  for (const rule of BACKEND_DRUG_INTERACTION_RULES) {
    const patA = new RegExp(rule.drugA, 'i');
    const patB = new RegExp(rule.drugB, 'i');
    const rxHasA = prescribedNames.some((m) => patA.test(m));
    const rxHasB = prescribedNames.some((m) => patB.test(m));
    const hxHasA = patA.test(combinedHistory);
    const hxHasB = patB.test(combinedHistory);

    const triggered =
      rule.type === 'drug-drug'
        ? (rxHasA && (rxHasB || hxHasB)) || (rxHasB && hxHasA)
        : rxHasA && hxHasB;

    if (triggered && !alerts.some((a) => a.message.includes(rule.title))) {
      alerts.push({
        alertType: 'Drug Interaction',
        severity: rule.severity,
        message: `${rule.title}: ${rule.mechanism} Recommendation: ${rule.recommendation}`,
        source: 'deterministic',
        acknowledgedBy: null,
        acknowledgedAt: null,
      });
    }
  }

  // 4. Unchecked medication flag
  for (const p of prescriptions) {
    const raw = p.medication.trim();
    if (!raw) continue;
    const isCurated = BACKEND_DRUG_INTERACTION_RULES.some(
      (r) => new RegExp(r.drugA, 'i').test(raw) || new RegExp(r.drugB, 'i').test(raw)
    );
    if (!isCurated) {
      alerts.push({
        alertType: 'Missing Info',
        severity: 'Low',
        message: `Unchecked Medication: '${raw}' is not in the curated interaction ruleset.`,
        source: 'deterministic',
        acknowledgedBy: null,
        acknowledgedAt: null,
      });
    }
  }

  return alerts;
}

export class VerificationService {
  constructor(
    private readonly store: ClinicalStore,
    private readonly secondaryVerifier: FaithfulnessVerifierAdapter
  ) {}

  /**
   * Deterministic quote/span hard gate + secondary XLM-R verifier + drug safety checks.
   * Invariant: Missing evidence is neutral/unknown ('unknown'), NEVER 'contradicted'.
   */
  async verifyDraft(input: {
    encounterId: string;
    transcriptId: string | null;
    transcriptText: string;
    soapNote: SOAPNotePayload;
    patientContext: PatientContextInput;
  }): Promise<{
    evidenceSpans: Array<Omit<EvidenceSpanRecord, 'id' | 'soapVersionId' | 'createdAt'>>;
    safetyAlerts: Array<Omit<SafetyAlertRecord, 'id' | 'soapVersionId' | 'createdAt'>>;
    verificationSummary: {
      gatePassed: boolean;
      supportedCount: number;
      unknownCount: number;
      contradictedCount: number;
    };
  }> {
    const claims = extractClaimsFromSoapNote(input.soapNote);
    const evidenceSpans: Array<Omit<EvidenceSpanRecord, 'id' | 'soapVersionId' | 'createdAt'>> =
      [];

    // 1. Deterministic quote/span hard gate
    for (const claim of claims) {
      const match = findBestQuoteInTranscript(input.transcriptText, claim.claimText);
      let verificationStatus: 'supported' | 'unknown' | 'contradicted' = 'unknown';

      if (match.quote) {
        const quoteNegated = hasNegationCue(match.quote);
        const claimNegated = claim.epistemicStatus === 'absent';
        const claimDoses = extractDosages(claim.claimText);
        const quoteDoses = extractDosages(match.quote);

        if (quoteNegated !== claimNegated && claim.section !== 'P') {
          // Explicit negation flip between transcript quote and SOAP claim
          verificationStatus = 'contradicted';
        } else if (
          claimDoses.length > 0 &&
          quoteDoses.length > 0 &&
          !claimDoses.every((d) => quoteDoses.includes(d))
        ) {
          // Explicit numeric/dosage mismatch against transcript quote
          verificationStatus = 'contradicted';
        } else {
          verificationStatus = 'supported';
        }
      } else {
        // Missing evidence MUST remain neutral/unknown, never contradiction
        verificationStatus = 'unknown';
      }

      evidenceSpans.push({
        transcriptId: input.transcriptId,
        section: claim.section,
        claimPath: claim.claimPath,
        claimText: claim.claimText,
        sourceQuote: match.quote,
        startOffset: match.startOffset,
        endOffset: match.endOffset,
        epistemicStatus: claim.epistemicStatus,
        temporality: claim.temporality,
        provenance: 'ai_extracted',
        verificationStatus,
      });
    }

    // 2. Secondary XLM-R faithfulness verifier (non-destructive; cannot turn missing evidence into contradiction)
    const secStart = Date.now();
    try {
      const sec = await this.secondaryVerifier.verify({
        transcriptText: input.transcriptText,
        soapNote: input.soapNote,
      });
      for (const secItem of sec.items) {
        const target = evidenceSpans.find((e) => e.claimPath === secItem.claimPath);
        if (!target) continue;
        // Only allow secondary verifier to flag contradiction when grounded quote exists
        if (target.verificationStatus === 'supported' && secItem.status === 'contradicted' && target.sourceQuote) {
          target.verificationStatus = 'contradicted';
        }
      }
      await this.store.recordModelRun({
        encounterId: input.encounterId,
        stage: 'verify',
        adapterName: 'FaithfulnessVerifierAdapter',
        modelId: sec.modelId,
        checkpointVersion: null,
        promptVersion: null,
        latencyMs: sec.latencyMs,
        status: 'ok',
      });
    } catch {
      await this.store.recordModelRun({
        encounterId: input.encounterId,
        stage: 'verify',
        adapterName: 'FaithfulnessVerifierAdapter',
        modelId: 'secondary-verifier-skipped',
        checkpointVersion: null,
        promptVersion: null,
        latencyMs: Date.now() - secStart,
        status: 'skipped',
      });
    }

    // 3. Deterministic Drug Safety Engine
    const safetyAlerts = runDeterministicSafetyEngine(
      input.soapNote.plan.prescriptions,
      input.patientContext
    );

    const contradictedCount = evidenceSpans.filter(
      (s) => s.verificationStatus === 'contradicted'
    ).length;
    const supportedCount = evidenceSpans.filter((s) => s.verificationStatus === 'supported').length;
    const unknownCount = evidenceSpans.filter((s) => s.verificationStatus === 'unknown').length;

    if (contradictedCount > 0) {
      safetyAlerts.push({
        alertType: 'Faithfulness Contradiction',
        severity: 'High',
        message: `${contradictedCount} SOAP claim(s) contradicted transcript evidence (negation or dosage mismatch). Clinician review required.`,
        source: 'deterministic-evidence-gate',
        acknowledgedBy: null,
        acknowledgedAt: null,
      });
    }

    return {
      evidenceSpans,
      safetyAlerts,
      verificationSummary: {
        gatePassed: contradictedCount === 0,
        supportedCount,
        unknownCount,
        contradictedCount,
      },
    };
  }
}
