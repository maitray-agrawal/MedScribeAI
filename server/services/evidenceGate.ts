import { HttpError } from '../middleware/security';
import {
  SOAPNotePayload,
  TranscriptRecord,
  V1ClinicalFact,
  V1ClinicalFactSchema,
  V1SOAPDraftPayload,
  V1SOAPDraftSchema,
} from '../types/clinical';

const PLACEHOLDER_STRINGS = [
  /^not documented\.?$/i,
  /^not performed(?:\/documented)?(?:\s+during this visit)?\.?$/i,
  /^none reviewed\.?$/i,
  /^not specified\.?$/i,
  /^unspecified\.?$/i,
  /^unknown$/i,
  /^n\/a$/i,
];

const AMBIGUOUS_DOSE_PATTERNS = [
  /\b(?:some|few|couple|several|as needed|prn|unknown dose|unspecified dose)\b/i,
];

const DOSE_NUMBER_UNIT_RE = /\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|units|tabs?|tablets?|capsules?|drops?|puffs?)\b/i;

export function isPlaceholderValue(value: string | null | undefined): boolean {
  if (value === null || value === undefined) return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return PLACEHOLDER_STRINGS.some((re) => re.test(trimmed));
}

export function detectPolarity(text: string): 'present' | 'absent' | 'uncertain' {
  if (/\b(?:no|not|denies|denied|without|negative for|absent|rules out|ruled out)\b/i.test(text)) {
    return 'absent';
  }
  if (/\b(?:maybe|possible|possibly|probable|suspect|suspected|unclear|uncertain|might|could be)\b/i.test(text)) {
    return 'uncertain';
  }
  return 'present';
}

export function detectExperiencer(text: string): 'patient' | 'family' | 'other' | 'unknown' {
  if (
    /\b(?:family history|fhx|mother|father|mom|dad|parent|sibling|brother|sister|grandmother|grandfather|uncle|aunt|hereditary)\b/i.test(
      text
    )
  ) {
    return 'family';
  }
  return 'patient';
}

export function sanitizeDoseValue(rawDose: string | null | undefined): string | null {
  if (isPlaceholderValue(rawDose)) return null;
  const trimmed = rawDose!.trim();
  if (AMBIGUOUS_DOSE_PATTERNS.some((re) => re.test(trimmed)) && !DOSE_NUMBER_UNIT_RE.test(trimmed)) {
    return null;
  }
  if (!DOSE_NUMBER_UNIT_RE.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function resolveExactTranscriptSpan(
  transcriptText: string,
  quote: string
): { start_offset: number; end_offset: number } | null {
  if (!quote) return null;
  const idx = transcriptText.indexOf(quote);
  if (idx === -1) return null;
  return { start_offset: idx, end_offset: idx + quote.length };
}

function normalizeNullField(
  val: string | null | undefined,
  fieldPath: string,
  missingSet: Set<string>
): string | null {
  if (isPlaceholderValue(val)) {
    missingSet.add(fieldPath);
    return null;
  }
  return val!.trim();
}

/**
 * Normalizes v1 SOAP draft fields: replaces legacy "Not documented" placeholders
 * with null and records every missing field in missing_information.
 */
export function normalizeV1SoapDraftNulls(draft: V1SOAPDraftPayload): V1SOAPDraftPayload {
  const missing = new Set<string>(draft.missing_information || []);

  const prescriptions = draft.plan.prescriptions.map((rx, idx) => {
    const cleanDose = sanitizeDoseValue(rx.dosage);
    if (cleanDose === null) missing.add(`plan.prescriptions[${idx}].dosage`);

    const cleanFreq = normalizeNullField(
      rx.frequency,
      `plan.prescriptions[${idx}].frequency`,
      missing
    );
    const cleanDur = rx.duration
      ? normalizeNullField(rx.duration, `plan.prescriptions[${idx}].duration`, missing)
      : null;

    return {
      medication: rx.medication.trim(),
      dosage: cleanDose,
      frequency: cleanFreq,
      duration: cleanDur,
      instructions: isPlaceholderValue(rx.instructions) ? null : rx.instructions!.trim(),
    };
  });

  const normalized: V1SOAPDraftPayload = {
    subjective: {
      chief_complaint: normalizeNullField(
        draft.subjective.chief_complaint,
        'subjective.chief_complaint',
        missing
      ),
      history_of_present_illness: normalizeNullField(
        draft.subjective.history_of_present_illness,
        'subjective.history_of_present_illness',
        missing
      ),
      review_of_systems: normalizeNullField(
        draft.subjective.review_of_systems ?? null,
        'subjective.review_of_systems',
        missing
      ),
      current_medications: (draft.subjective.current_medications || []).filter(
        (m) => !isPlaceholderValue(m)
      ),
      allergies: (draft.subjective.allergies || []).filter((a) => !isPlaceholderValue(a)),
      family_history: (draft.subjective.family_history || []).filter(
        (f) => !isPlaceholderValue(f)
      ),
    },
    objective: {
      vital_signs: normalizeNullField(
        draft.objective.vital_signs,
        'objective.vital_signs',
        missing
      ),
      physical_exam: normalizeNullField(
        draft.objective.physical_exam,
        'objective.physical_exam',
        missing
      ),
      labs_and_imaging: normalizeNullField(
        draft.objective.labs_and_imaging,
        'objective.labs_and_imaging',
        missing
      ),
    },
    assessment: {
      primary_diagnosis: normalizeNullField(
        draft.assessment.primary_diagnosis,
        'assessment.primary_diagnosis',
        missing
      ),
      differential_diagnoses: (draft.assessment.differential_diagnoses || []).filter(
        (d) => !isPlaceholderValue(d)
      ),
      clinical_summary: normalizeNullField(
        draft.assessment.clinical_summary,
        'assessment.clinical_summary',
        missing
      ),
    },
    plan: {
      prescriptions,
      diagnostic_tests_ordered: (draft.plan.diagnostic_tests_ordered || []).filter(
        (t) => !isPlaceholderValue(t)
      ),
      patient_education: normalizeNullField(
        draft.plan.patient_education,
        'plan.patient_education',
        missing
      ),
      follow_up: normalizeNullField(draft.plan.follow_up, 'plan.follow_up', missing),
    },
    missing_information: Array.from(missing).sort(),
    billing_suggestions: draft.billing_suggestions,
  };

  return V1SOAPDraftSchema.parse(normalized);
}

export function listPopulatedV1FieldPaths(draft: V1SOAPDraftPayload): Array<{
  fieldPath: string;
  value: string;
}> {
  const fields: Array<{ fieldPath: string; value: string }> = [];
  const push = (fieldPath: string, value: string | null | undefined) => {
    if (value !== null && value !== undefined && value.trim()) {
      fields.push({ fieldPath, value: value.trim() });
    }
  };

  push('subjective.chief_complaint', draft.subjective.chief_complaint);
  push('subjective.history_of_present_illness', draft.subjective.history_of_present_illness);
  push('subjective.review_of_systems', draft.subjective.review_of_systems);
  draft.subjective.family_history.forEach((f, idx) =>
    push(`subjective.family_history[${idx}]`, f)
  );
  push('objective.vital_signs', draft.objective.vital_signs);
  push('objective.physical_exam', draft.objective.physical_exam);
  push('objective.labs_and_imaging', draft.objective.labs_and_imaging);
  push('assessment.primary_diagnosis', draft.assessment.primary_diagnosis);
  push('assessment.clinical_summary', draft.assessment.clinical_summary);
  draft.plan.prescriptions.forEach((rx, idx) => {
    push(`plan.prescriptions[${idx}].medication`, rx.medication);
    push(`plan.prescriptions[${idx}].dosage`, rx.dosage);
    push(`plan.prescriptions[${idx}].frequency`, rx.frequency);
  });
  push('plan.patient_education', draft.plan.patient_education);
  push('plan.follow_up', draft.plan.follow_up);

  return fields;
}

export interface ContradictionFinding {
  field_path: string;
  reason: string;
  quotes: string[];
}

const CLINICAL_CONCEPT_KEYWORDS = [
  'fever',
  'chest pain',
  'cough',
  'headache',
  'shortness of breath',
  'nausea',
  'vomiting',
  'diarrhea',
  'dizziness',
  'rash',
];

export function detectContradictions(
  transcriptText: string,
  facts: V1ClinicalFact[]
): ContradictionFinding[] {
  const contradictions: ContradictionFinding[] = [];

  // 1. Check quote polarity vs asserted fact polarity (for patient current symptoms)
  for (const fact of facts) {
    if (!fact.evidence) continue;
    const quotePolarity = detectPolarity(fact.evidence.quote);
    if (
      fact.experiencer === 'patient' &&
      quotePolarity === 'absent' &&
      fact.polarity === 'present'
    ) {
      contradictions.push({
        field_path: fact.field_path,
        reason: `Fact asserts present finding while transcript quote states absence ("${fact.evidence.quote}").`,
        quotes: [fact.evidence.quote],
      });
    }
  }

  // 2. Check intra-transcript contradictory symptom assertions (same symptom both absent and affirmed)
  const sentences = transcriptText
    .split(/[.!?\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const concept of CLINICAL_CONCEPT_KEYWORDS) {
    const presentQuotes: string[] = [];
    const absentQuotes: string[] = [];
    const conceptRe = new RegExp(`\\b${concept.replace(/\s+/g, '\\s+')}\\b`, 'i');

    for (const s of sentences) {
      if (!conceptRe.test(s)) continue;
      if (detectExperiencer(s) === 'family') continue;
      const pol = detectPolarity(s);
      if (pol === 'absent') absentQuotes.push(s);
      else if (pol === 'present') presentQuotes.push(s);
    }

    if (presentQuotes.length > 0 && absentQuotes.length > 0) {
      contradictions.push({
        field_path: `concept.${concept.replace(/\s+/g, '_')}`,
        reason: `Contradictory transcript statements for '${concept}' (both present and absent).`,
        quotes: [...presentQuotes, ...absentQuotes],
      });
    }
  }

  return contradictions;
}

export interface EvidenceGateResult {
  draft: V1SOAPDraftPayload;
  facts: V1ClinicalFact[];
  contradictions: ContradictionFinding[];
  missing_information: string[];
  gatePassed: boolean;
}

/**
 * Deterministic Evidence Gate (Hard Gate):
 * 1. Rejects stale transcript_version_id when newer transcript exists or version not in encounter.
 * 2. Rejects any AI-extracted fact whose quote is not an exact substring at [start_offset, end_offset].
 * 3. Rejects out-of-range spans.
 * 4. Requires every populated clinical field to have a grounded evidence reference or provenance='clinician_entered'.
 * 5. Enforces null + missing_information for absent fields (never "Not documented").
 * 6. Flags contradictory statements.
 */
export function runDeterministicEvidenceGate(input: {
  encounterTranscripts: TranscriptRecord[];
  targetTranscriptId: string;
  rawDraft: V1SOAPDraftPayload;
  rawFacts: unknown[];
}): EvidenceGateResult {
  if (input.encounterTranscripts.length === 0) {
    throw new HttpError(409, 'No stored transcript found for encounter.', 'STALE_VERSION');
  }

  const sortedTranscripts = [...input.encounterTranscripts].sort(
    (a, b) => b.versionNumber - a.versionNumber
  );
  const latestTranscript = sortedTranscripts[0];
  const targetTranscript = sortedTranscripts.find((t) => t.id === input.targetTranscriptId);

  if (!targetTranscript) {
    throw new HttpError(
      409,
      'Referenced transcript_version_id does not belong to this encounter.',
      'STALE_VERSION'
    );
  }
  if (targetTranscript.id !== latestTranscript.id) {
    throw new HttpError(
      409,
      'Stale transcript_version_id: a newer transcript version exists for this encounter.',
      'STALE_VERSION'
    );
  }

  const transcriptText = targetTranscript.rawText;
  const draft = normalizeV1SoapDraftNulls(input.rawDraft);

  const facts: V1ClinicalFact[] = [];
  for (const rawFact of input.rawFacts) {
    const parsed = V1ClinicalFactSchema.safeParse(rawFact);
    if (!parsed.success) {
      throw new HttpError(400, 'Invalid ClinicalFact structure.', 'VALIDATION_ERROR');
    }
    const fact = parsed.data;

    if (fact.provenance === 'ai_extracted') {
      if (!fact.evidence) {
        throw new HttpError(
          422,
          `AI-extracted fact '${fact.field_path}' is missing an evidence reference.`,
          'QUOTE_MISMATCH'
        );
      }

      if (fact.evidence.transcript_version_id !== targetTranscript.id) {
        throw new HttpError(
          409,
          `Fact '${fact.field_path}' references stale or mismatched transcript_version_id.`,
          'STALE_VERSION'
        );
      }

      const { start_offset, end_offset, quote } = fact.evidence;
      if (
        start_offset < 0 ||
        end_offset <= start_offset ||
        end_offset > transcriptText.length
      ) {
        throw new HttpError(
          422,
          `Evidence span [${start_offset}, ${end_offset}] for '${fact.field_path}' is out of range (transcript length ${transcriptText.length}).`,
          'QUOTE_MISMATCH'
        );
      }

      const slice = transcriptText.slice(start_offset, end_offset);
      if (slice !== quote) {
        throw new HttpError(
          422,
          `Quote mismatch at span [${start_offset}, ${end_offset}] for '${fact.field_path}'.`,
          'QUOTE_MISMATCH'
        );
      }
    }

    facts.push(fact);
  }

  // Ensure every populated clinical field in the v1 SOAP draft is grounded by an evidence-verified fact or clinician-entered
  const populatedFields = listPopulatedV1FieldPaths(draft);
  for (const field of populatedFields) {
    const coveringFact = facts.find(
      (f) =>
        f.field_path === field.fieldPath &&
        (f.provenance === 'clinician_entered' || f.evidence !== null)
    );
    if (!coveringFact) {
      throw new HttpError(
        422,
        `Populated clinical field '${field.fieldPath}' lacks transcript evidence or clinician provenance.`,
        'QUOTE_MISMATCH'
      );
    }
  }

  const contradictions = detectContradictions(transcriptText, facts);

  return {
    draft,
    facts,
    contradictions,
    missing_information: draft.missing_information,
    gatePassed: contradictions.length === 0,
  };
}

/**
 * Converts a validated v1 draft into the canonical storage SOAPNotePayload shape
 * while keeping missing_information accurate and never injecting "Not documented" strings.
 */
export function v1DraftToStoragePayload(draft: V1SOAPDraftPayload): SOAPNotePayload {
  return {
    subjective: {
      chief_complaint: draft.subjective.chief_complaint ?? '',
      history_of_present_illness: draft.subjective.history_of_present_illness ?? '',
      review_of_systems: draft.subjective.review_of_systems ?? undefined,
      current_medications: draft.subjective.current_medications,
      allergies: draft.subjective.allergies,
    },
    objective: {
      vital_signs: draft.objective.vital_signs ?? '',
      physical_exam: draft.objective.physical_exam ?? '',
      labs_and_imaging: draft.objective.labs_and_imaging ?? '',
    },
    assessment: {
      primary_diagnosis: draft.assessment.primary_diagnosis ?? '',
      differential_diagnoses: draft.assessment.differential_diagnoses,
      clinical_summary: draft.assessment.clinical_summary ?? '',
    },
    plan: {
      prescriptions: draft.plan.prescriptions.map((rx) => ({
        medication: rx.medication,
        dosage: rx.dosage ?? '',
        frequency: rx.frequency ?? '',
        duration: rx.duration ?? undefined,
        instructions: rx.instructions ?? '',
      })),
      diagnostic_tests_ordered: draft.plan.diagnostic_tests_ordered,
      patient_education: draft.plan.patient_education ?? '',
      follow_up: draft.plan.follow_up ?? '',
    },
    billing_suggestions: draft.billing_suggestions,
    meta: {
      uncertainty_flagged: draft.missing_information.length > 0,
      time_saved_estimate_minutes: 0,
    },
  };
}
