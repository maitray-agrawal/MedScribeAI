import { PatientContextInput } from '../adapters/types';
import { PrescriptionItem, SafetyAlertRecord } from '../types/clinical';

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

export function runDeterministicSafetyEngine(
  prescriptions: PrescriptionItem[],
  patientContext: PatientContextInput
): Array<Omit<SafetyAlertRecord, 'id' | 'soapVersionId' | 'createdAt'>> {
  const alerts: Array<Omit<SafetyAlertRecord, 'id' | 'soapVersionId' | 'createdAt'>> = [];
  const combinedHistory =
    `${patientContext.currentMedications || ''} ${patientContext.medicalHistory || ''}`.toLowerCase();
  const allergies = (patientContext.knownAllergies || '').toLowerCase();
  const prescribedNames = prescriptions.map((p) => (p.medication || '').trim().toLowerCase());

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
