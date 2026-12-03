import { createHash } from 'node:crypto';
import { HttpError } from '../middleware/security';
import {
  BillingSuggestionRecord,
  ClinicRecord,
  EncounterRecord,
  PatientRecord,
  SOAPNoteVersionRecord,
} from '../types/clinical';
import { computeSoapContentHash } from '../utils/crypto';

export interface FhirR4Resource {
  resourceType: string;
  id: string;
  [key: string]: unknown;
}

export interface FhirR4Bundle {
  resourceType: 'Bundle';
  id: string;
  type: 'collection';
  timestamp: string;
  entry: Array<{
    fullUrl: string;
    resource: FhirR4Resource;
  }>;
}

export interface FhirR4ValidationResult {
  valid: boolean;
  fhirVersion: 'R4 (4.0.1)';
  entryCount: number;
  resourceTypes: string[];
  errors: string[];
  warnings: string[];
}

export function deterministicUuid(seed: string): string {
  const hex = createHash('sha256').update(seed).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

export function escapeXhtml(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface BuildFhirExportInput {
  encounter: EncounterRecord;
  version: SOAPNoteVersionRecord;
  patient: PatientRecord | null;
  clinic: ClinicRecord | null;
  billingSuggestions: BillingSuggestionRecord[];
  /**
   * Prescription indices or medication names explicitly ordered by the licensed doctor.
   * Only explicitly ordered medications may receive MedicationRequest.status='active' & intent='order'.
   */
  doctorOrderedMedications?: string[];
}

const VALID_TERMINOLOGY_SYSTEMS = new Set([
  'http://terminology.hl7.org/CodeSystem/v3-ActCode',
  'http://terminology.hl7.org/CodeSystem/condition-clinical',
  'http://terminology.hl7.org/CodeSystem/condition-ver-status',
  'http://hl7.org/fhir/sid/icd-10',
  'http://loinc.org',
]);

export function buildApprovedFhirR4Bundle(input: BuildFhirExportInput): FhirR4Bundle {
  const { encounter, version, patient, clinic, billingSuggestions } = input;

  if (version.status !== 'approved') {
    throw new HttpError(
      409,
      `Export blocked: note version ${version.versionNumber} has status '${version.status}'. Only explicitly approved versions can be exported.`,
      'NOT_APPROVED'
    );
  }

  const recomputedHash = computeSoapContentHash(version.soapPayload);
  if (recomputedHash !== version.contentSha256) {
    throw new HttpError(
      409,
      'Integrity verification failed: approved content hash mismatch',
      'STALE_VERSION'
    );
  }

  const timestamp = version.approvedAt || version.createdAt;
  const bundleUuid = deterministicUuid(`bundle:${encounter.id}:${version.id}`);
  const patientUuid = deterministicUuid(`patient:${patient?.id || encounter.patientId}`);
  const encounterUuid = deterministicUuid(`encounter:${encounter.id}`);

  const orderedSet = new Set(
    (input.doctorOrderedMedications || []).map((m) => m.trim().toLowerCase()).filter(Boolean)
  );

  const entries: Array<{ fullUrl: string; resource: FhirR4Resource }> = [];
  const soap = version.soapPayload;

  // 1. Patient
  entries.push({
    fullUrl: `urn:uuid:${patientUuid}`,
    resource: {
      resourceType: 'Patient',
      id: patientUuid,
      name: [{ use: 'official', text: patient?.fullName || 'Anonymous Patient' }],
      gender:
        patient?.sex?.toLowerCase() === 'female'
          ? 'female'
          : patient?.sex?.toLowerCase() === 'male'
            ? 'male'
            : 'other',
    },
  });

  // 2. Encounter
  entries.push({
    fullUrl: `urn:uuid:${encounterUuid}`,
    resource: {
      resourceType: 'Encounter',
      id: encounterUuid,
      status: 'finished',
      class: {
        system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode',
        code: encounter.encounterType === 'Telehealth' ? 'VR' : 'AMB',
        display: encounter.encounterType || 'Ambulatory',
      },
      subject: { reference: `urn:uuid:${patientUuid}` },
      location: [{ location: { display: clinic?.name || 'MedScribe Clinic' } }],
    },
  });

  // 3. Conditions (ICD-10 suggestions stay unconfirmed unless doctor explicitly confirmed)
  const icdItems = billingSuggestions.filter((b) => b.codeSystem === 'ICD-10');
  icdItems.forEach((icd, idx) => {
    const condUuid = deterministicUuid(`condition:${version.id}:${idx}:${icd.code}`);
    const verStatus = icd.isConfirmedByDoctor ? 'confirmed' : 'unconfirmed';
    entries.push({
      fullUrl: `urn:uuid:${condUuid}`,
      resource: {
        resourceType: 'Condition',
        id: condUuid,
        clinicalStatus: {
          coding: [
            {
              system: 'http://terminology.hl7.org/CodeSystem/condition-clinical',
              code: 'active',
            },
          ],
        },
        verificationStatus: {
          coding: [
            {
              system: 'http://terminology.hl7.org/CodeSystem/condition-ver-status',
              code: verStatus,
            },
          ],
        },
        code: {
          coding: [
            {
              system: 'http://hl7.org/fhir/sid/icd-10',
              code: icd.code,
              display: icd.description,
            },
          ],
          text: icd.description,
        },
        subject: { reference: `urn:uuid:${patientUuid}` },
        encounter: { reference: `urn:uuid:${encounterUuid}` },
      },
    });
  });

  // 4. MedicationRequest (never active unless doctor explicitly ordered it; omit missing duration cleanly)
  soap.plan.prescriptions.forEach((rx, idx) => {
    const medUuid = deterministicUuid(`medrequest:${version.id}:${idx}:${rx.medication}`);
    const explicitlyOrdered =
      Boolean(version.approvedBy) &&
      orderedSet.has((rx.medication || '').trim().toLowerCase());

    const status = explicitlyOrdered ? 'active' : 'draft';
    const intent = explicitlyOrdered ? 'order' : 'proposal';

    const doseParts: string[] = [];
    if (rx.dosage && rx.dosage.trim()) doseParts.push(rx.dosage.trim());
    if (rx.frequency && rx.frequency.trim()) doseParts.push(rx.frequency.trim());
    if (rx.duration && rx.duration.trim()) doseParts.push(`for ${rx.duration.trim()}`);
    let dosageText = doseParts.join(' ').trim();
    if (rx.instructions && rx.instructions.trim()) {
      dosageText = dosageText ? `${dosageText}. ${rx.instructions.trim()}` : rx.instructions.trim();
    }

    entries.push({
      fullUrl: `urn:uuid:${medUuid}`,
      resource: {
        resourceType: 'MedicationRequest',
        id: medUuid,
        status,
        intent,
        medicationCodeableConcept: { text: rx.medication },
        subject: { reference: `urn:uuid:${patientUuid}` },
        encounter: { reference: `urn:uuid:${encounterUuid}` },
        ...(dosageText
          ? {
              dosageInstruction: [
                {
                  text: dosageText,
                },
              ],
            }
          : {}),
      },
    });
  });

  // 5. Composition (strictly escaped XHTML)
  const compUuid = deterministicUuid(`composition:${version.id}`);
  const subjDiv = `<div xmlns="http://www.w3.org/1999/xhtml"><p><strong>Chief Complaint:</strong> ${escapeXhtml(soap.subjective.chief_complaint)}</p><p><strong>HPI:</strong> ${escapeXhtml(soap.subjective.history_of_present_illness)}</p></div>`;
  const objDiv = `<div xmlns="http://www.w3.org/1999/xhtml"><p><strong>Vitals:</strong> ${escapeXhtml(soap.objective.vital_signs)}</p><p><strong>Physical Exam:</strong> ${escapeXhtml(soap.objective.physical_exam)}</p></div>`;
  const asmtDiv = `<div xmlns="http://www.w3.org/1999/xhtml"><p><strong>Diagnosis:</strong> ${escapeXhtml(soap.assessment.primary_diagnosis)}</p><p><strong>Summary:</strong> ${escapeXhtml(soap.assessment.clinical_summary)}</p></div>`;
  const planDiv = `<div xmlns="http://www.w3.org/1999/xhtml"><p><strong>Education:</strong> ${escapeXhtml(soap.plan.patient_education)}</p><p><strong>Follow-up:</strong> ${escapeXhtml(soap.plan.follow_up)}</p></div>`;

  entries.push({
    fullUrl: `urn:uuid:${compUuid}`,
    resource: {
      resourceType: 'Composition',
      id: compUuid,
      status: 'final',
      type: {
        coding: [{ system: 'http://loinc.org', code: '11506-3', display: 'Progress Note' }],
        text: 'Clinical Progress Note (SOAP)',
      },
      subject: { reference: `urn:uuid:${patientUuid}` },
      encounter: { reference: `urn:uuid:${encounterUuid}` },
      author: [{ display: version.approvedBy ? `Practitioner/${version.approvedBy}` : 'Practitioner' }],
      date: timestamp,
      title: 'MedScribeAI Approved Clinical SOAP Note',
      identifier: {
        system: 'urn:medscribe:note-version-sha256',
        value: version.contentSha256,
      },
      section: [
        {
          title: 'Subjective',
          code: { coding: [{ system: 'http://loinc.org', code: '61150-0', display: 'Subjective Note' }] },
          text: { status: 'generated', div: subjDiv },
        },
        {
          title: 'Objective',
          code: { coding: [{ system: 'http://loinc.org', code: '61149-2', display: 'Objective Note' }] },
          text: { status: 'generated', div: objDiv },
        },
        {
          title: 'Assessment',
          code: { coding: [{ system: 'http://loinc.org', code: '51848-0', display: 'Assessment Note' }] },
          text: { status: 'generated', div: asmtDiv },
        },
        {
          title: 'Plan',
          code: { coding: [{ system: 'http://loinc.org', code: '18776-5', display: 'Plan Note' }] },
          text: { status: 'generated', div: planDiv },
        },
      ],
    },
  });

  return {
    resourceType: 'Bundle',
    id: bundleUuid,
    type: 'collection',
    timestamp,
    entry: entries,
  };
}

/**
 * Validates a FHIR R4 Bundle structurally, checks internal references, terminology systems,
 * MedicationRequest status/intent invariants, Condition verificationStatus, and XHTML escaping.
 */
export function validateFhirR4Bundle(bundle: FhirR4Bundle): FhirR4ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (bundle.resourceType !== 'Bundle') errors.push('Bundle.resourceType must be Bundle');
  if (bundle.type !== 'collection') errors.push('Bundle.type must be collection');
  if (!bundle.id || !/^[a-f0-9-]{36}$/i.test(bundle.id)) {
    errors.push('Bundle.id must be a deterministic UUID');
  }
  if (!bundle.timestamp || Number.isNaN(Date.parse(bundle.timestamp))) {
    errors.push('Bundle.timestamp must be valid ISO-8601 date-time');
  }

  const fullUrls = new Set<string>();
  const resourceTypes: string[] = [];

  for (const entry of bundle.entry || []) {
    if (!entry.fullUrl.startsWith('urn:uuid:')) {
      errors.push(`Entry fullUrl must use urn:uuid:, got ${entry.fullUrl}`);
    }
    if (fullUrls.has(entry.fullUrl)) {
      errors.push(`Duplicate fullUrl ${entry.fullUrl}`);
    }
    fullUrls.add(entry.fullUrl);
    if (!entry.resource?.resourceType || !entry.resource?.id) {
      errors.push(`Entry ${entry.fullUrl} missing resourceType or id`);
      continue;
    }
    resourceTypes.push(entry.resource.resourceType);
  }

  // Validate references, terminology systems, MedicationRequest, Condition, Composition XHTML
  for (const entry of bundle.entry || []) {
    const r = entry.resource;
    const subjectRef = (r.subject as { reference?: string } | undefined)?.reference;
    if (subjectRef && !fullUrls.has(subjectRef)) {
      errors.push(`${r.resourceType}/${r.id} unresolved subject.reference: ${subjectRef}`);
    }
    const encRef = (r.encounter as { reference?: string } | undefined)?.reference;
    if (encRef && !fullUrls.has(encRef)) {
      errors.push(`${r.resourceType}/${r.id} unresolved encounter.reference: ${encRef}`);
    }

    if (r.resourceType === 'Condition') {
      const verCode = (r.verificationStatus as { coding?: Array<{ code?: string; system?: string }> })
        ?.coding?.[0]?.code;
      const verSystem = (r.verificationStatus as { coding?: Array<{ system?: string }> })
        ?.coding?.[0]?.system;
      const icdSystem = (r.code as { coding?: Array<{ system?: string }> })?.coding?.[0]?.system;
      if (verSystem && !VALID_TERMINOLOGY_SYSTEMS.has(verSystem)) {
        errors.push(`Invalid Condition.verificationStatus system: ${verSystem}`);
      }
      if (icdSystem && !VALID_TERMINOLOGY_SYSTEMS.has(icdSystem)) {
        errors.push(`Invalid Condition.code system: ${icdSystem}`);
      }
      if (!verCode || !['unconfirmed', 'confirmed', 'provisional'].includes(verCode)) {
        errors.push(`Invalid Condition.verificationStatus code: ${verCode}`);
      }
    }

    if (r.resourceType === 'MedicationRequest') {
      const dosages = (r.dosageInstruction as Array<{ text?: string }> | undefined) || [];
      for (const d of dosages) {
        if (d.text && /\bundefined\b|\bnull\b/i.test(d.text)) {
          errors.push(`MedicationRequest/${r.id} dosageInstruction contains undefined/null: ${d.text}`);
        }
      }
      if (r.status === 'active' && r.intent !== 'order') {
        errors.push(`MedicationRequest/${r.id} active status requires intent=order`);
      }
    }

    if (r.resourceType === 'Composition') {
      if (r.status !== 'final') {
        errors.push(`Approved Composition/${r.id} status must be final`);
      }
      const typeSys = (r.type as { coding?: Array<{ system?: string }> })?.coding?.[0]?.system;
      if (typeSys && !VALID_TERMINOLOGY_SYSTEMS.has(typeSys)) {
        errors.push(`Invalid Composition.type system: ${typeSys}`);
      }
      const sections = (r.section as Array<{ text?: { div?: string }; code?: { coding?: Array<{ system?: string }> } }> | undefined) || [];
      for (const sec of sections) {
        const div = sec.text?.div || '';
        if (!div.startsWith('<div xmlns="http://www.w3.org/1999/xhtml">') || !div.endsWith('</div>')) {
          errors.push(`Composition/${r.id} section missing valid XHTML div wrapper`);
        }
        if (/<script\b/i.test(div)) {
          errors.push(`Composition/${r.id} section contains unescaped <script> tag`);
        }
        const secSys = sec.code?.coding?.[0]?.system;
        if (secSys && !VALID_TERMINOLOGY_SYSTEMS.has(secSys)) {
          errors.push(`Invalid Composition.section.code system: ${secSys}`);
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    fhirVersion: 'R4 (4.0.1)',
    entryCount: bundle.entry.length,
    resourceTypes,
    errors,
    warnings,
  };
}
