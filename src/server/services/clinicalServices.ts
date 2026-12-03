import crypto from 'node:crypto';
import type { Clinic, PatientRecord, SoapNoteVersionRecord } from '../types';
import { patientRecordToPatientInfo } from '../types';
import { checkDrugInteractions } from '../../utils/drugInteractionChecker';
import type { SafetyAlert, SOAPNote } from '../../types';
import { FhirExportNotApprovedError } from '../middleware/errorHandler';

export function computeSoapContentSha256(
  soapPayload: SOAPNote,
  encounterId: string,
  versionNumber: number
): string {
  const canonical = JSON.stringify({
    encounterId,
    versionNumber,
    soapPayload,
  });
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function mergeDeterministicSafetyAlerts(
  soap: SOAPNote,
  patient: PatientRecord
): SafetyAlert[] {
  const patientInfo = patientRecordToPatientInfo(patient);
  const deterministicAlerts = checkDrugInteractions(
    soap.plan?.prescriptions || [],
    patientInfo.currentMedications || '',
    patientInfo.medicalHistory || '',
    patientInfo.knownAllergies || ''
  );
  const existing = soap.safety_alerts || [];
  const seen = new Set(existing.map((a) => `${a.type}|${a.message}`.toLowerCase()));
  const merged = [...existing];
  for (const al of deterministicAlerts) {
    const key = `${al.type}|${al.message}`.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(al);
    }
  }
  return merged;
}

export function exportApprovedVersionToFhirR4(
  version: SoapNoteVersionRecord,
  patient: PatientRecord,
  clinic: Clinic | null
): Record<string, unknown> {
  if (version.status !== 'approved') {
    throw new FhirExportNotApprovedError();
  }

  const timestamp = version.approvedAt || version.createdAt;
  const patientId = `patient-${patient.id}`;
  const encounterId = `encounter-${version.encounterId}`;

  const medRequests = (version.soapPayload.plan?.prescriptions || []).map((rx, idx) => {
    const durationPart =
      rx.duration && rx.duration.trim() && rx.duration.trim().toLowerCase() !== 'not documented'
        ? ` for ${rx.duration.trim()}`
        : '';
    const dosageText = `${rx.dosage || ''} ${rx.frequency || ''}${durationPart}. ${rx.instructions || ''}`.trim();

    return {
      fullUrl: `urn:uuid:medreq-${version.id}-${idx + 1}`,
      resource: {
        resourceType: 'MedicationRequest',
        id: `medreq-${version.id}-${idx + 1}`,
        status: 'active',
        intent: 'order',
        medicationCodeableConcept: { text: rx.medication },
        subject: { reference: `Patient/${patientId}` },
        encounter: { reference: `Encounter/${encounterId}` },
        authoredOn: timestamp,
        dosageInstruction: [{ text: dosageText }],
      },
    };
  });

  const conditionResource = {
    fullUrl: `urn:uuid:condition-${version.id}`,
    resource: {
      resourceType: 'Condition',
      id: `condition-${version.id}`,
      clinicalStatus: {
        coding: [
          {
            system: 'http://terminology.hl7.org/CodeSystem/condition-clinical',
            code: 'active',
            display: 'Active',
          },
        ],
      },
      verificationStatus: {
        coding: [
          {
            system: 'http://terminology.hl7.org/CodeSystem/condition-ver-status',
            code: 'confirmed',
            display: 'Confirmed',
          },
        ],
      },
      code: { text: version.soapPayload.assessment?.primary_diagnosis || 'Clinical Assessment' },
      subject: { reference: `Patient/${patientId}` },
      encounter: { reference: `Encounter/${encounterId}` },
    },
  };

  return {
    resourceType: 'Bundle',
    id: `fhir-bundle-${version.id}`,
    type: 'collection',
    timestamp,
    meta: {
      tag: [
        { system: 'https://medscribe.local/fhir/note-version-id', code: version.id },
        { system: 'https://medscribe.local/fhir/content-sha256', code: version.contentSha256 || '' },
      ],
    },
    entry: [
      {
        fullUrl: `urn:uuid:${patientId}`,
        resource: {
          resourceType: 'Patient',
          id: patientId,
          name: [{ text: patient.fullName }],
          gender: patient.sex ? patient.sex.toLowerCase() : 'unknown',
        },
      },
      {
        fullUrl: `urn:uuid:${encounterId}`,
        resource: {
          resourceType: 'Encounter',
          id: encounterId,
          status: 'finished',
          subject: { reference: `Patient/${patientId}` },
          serviceProvider: clinic ? { display: clinic.name } : undefined,
        },
      },
      conditionResource,
      ...medRequests,
      {
        fullUrl: `urn:uuid:composition-${version.id}`,
        resource: {
          resourceType: 'Composition',
          id: `composition-${version.id}`,
          status: 'final',
          type: { text: 'Outpatient Clinical SOAP Note (Doctor Approved)' },
          subject: { reference: `Patient/${patientId}` },
          encounter: { reference: `Encounter/${encounterId}` },
          date: timestamp,
          author: version.approvedBy ? [{ reference: `Practitioner/${version.approvedBy}` }] : [],
          title: `SOAP Note v${version.versionNumber}`,
          section: [
            { title: 'Subjective', text: { status: 'generated', div: version.soapPayload.subjective.history_of_present_illness } },
            { title: 'Objective', text: { status: 'generated', div: version.soapPayload.objective.vital_signs } },
            { title: 'Assessment', text: { status: 'generated', div: version.soapPayload.assessment.clinical_summary } },
            { title: 'Plan', text: { status: 'generated', div: version.soapPayload.plan.follow_up } },
          ],
        },
      },
    ],
  };
}
