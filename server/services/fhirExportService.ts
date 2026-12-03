import { ClinicalStore } from '../db/store';
import { HttpError } from '../middleware/security';
import { SessionClaims } from '../types/auth';
import { computeSoapContentHash } from '../utils/crypto';
import { AuditService } from './auditService';

export class FhirExportService {
  constructor(
    private readonly store: ClinicalStore,
    private readonly audit: AuditService
  ) {}

  async exportApprovedVersion(
    encounterId: string,
    versionId: string,
    actor: SessionClaims,
    clientIp?: string
  ) {
    const encounter = await this.store.getEncounter(encounterId);
    if (!encounter) throw new HttpError(404, 'Encounter not found', 'VALIDATION_ERROR');
    if (actor.role !== 'super_admin' && encounter.clinicId !== actor.clinicId) {
      throw new HttpError(403, 'Cross-clinic export forbidden', 'FORBIDDEN');
    }
    if (actor.role === 'patient') {
      const p = await this.store.getPatient(encounter.patientId);
      if (!p || p.userId !== actor.sub) {
        throw new HttpError(403, 'Patient cannot export another patient record', 'FORBIDDEN');
      }
    }

    const version = await this.store.getNoteVersion(versionId);
    if (!version || version.encounterId !== encounter.id) {
      throw new HttpError(404, 'Note version not found for encounter', 'NOT_FOUND');
    }

    // Export strictly requires APPROVED version ONLY
    if (version.status !== 'approved') {
      throw new HttpError(
        409,
        `Export blocked: note version ${version.versionNumber} has status '${version.status}'. Only explicitly approved versions can be exported.`,
        'NOT_APPROVED'
      );
    }

    // Verify SHA-256 content integrity before exporting
    const recomputedHash = computeSoapContentHash(version.soapPayload);
    if (recomputedHash !== version.contentSha256) {
      throw new HttpError(
        409,
        'Integrity verification failed: approved content hash mismatch',
        'STALE_VERSION'
      );
    }

    const [patient, clinic, billingSuggestions] = await Promise.all([
      this.store.getPatient(encounter.patientId),
      this.store.getClinic(encounter.clinicId),
      this.store.getBillingSuggestions(version.id),
    ]);

    const timestamp = new Date().toISOString();
    const bundleId = `bundle-medscribe-${version.id}`;
    const patientRefId = patient?.id || encounter.patientId;
    const soap = version.soapPayload;

    const entries: Array<{ fullUrl: string; resource: Record<string, unknown> }> = [];

    entries.push({
      fullUrl: `urn:uuid:${patientRefId}`,
      resource: {
        resourceType: 'Patient',
        id: patientRefId,
        name: [{ use: 'official', text: patient?.fullName || 'Anonymous Patient' }],
        gender:
          patient?.sex?.toLowerCase() === 'female'
            ? 'female'
            : patient?.sex?.toLowerCase() === 'male'
              ? 'male'
              : 'other',
      },
    });

    entries.push({
      fullUrl: `urn:uuid:${encounter.id}`,
      resource: {
        resourceType: 'Encounter',
        id: encounter.id,
        status: 'finished',
        class: {
          system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode',
          code: encounter.encounterType === 'Telehealth' ? 'VR' : 'AMB',
          display: encounter.encounterType,
        },
        subject: { reference: `Patient/${patientRefId}` },
        location: [{ location: { display: clinic?.name || 'MedScribe Clinic' } }],
      },
    });

    const icdItems = billingSuggestions.filter((b) => b.codeSystem === 'ICD-10');
    icdItems.forEach((icd, idx) => {
      const condId = `condition-${idx + 1}-${version.id}`;
      // ICD/CPT stay unconfirmed unless explicitly confirmed by doctor
      const verStatus = icd.isConfirmedByDoctor ? 'confirmed' : 'unconfirmed';
      entries.push({
        fullUrl: `urn:uuid:${condId}`,
        resource: {
          resourceType: 'Condition',
          id: condId,
          clinicalStatus: {
            coding: [
              { system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code: 'active' },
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
          subject: { reference: `Patient/${patientRefId}` },
          encounter: { reference: `Encounter/${encounter.id}` },
        },
      });
    });

    soap.plan.prescriptions.forEach((rx, idx) => {
      const rxId = `medrequest-${idx + 1}-${version.id}`;
      const durationSegment = rx.duration?.trim() ? ` for ${rx.duration.trim()}` : '';
      const instructionsSegment = rx.instructions?.trim() ? `. ${rx.instructions.trim()}` : '';
      entries.push({
        fullUrl: `urn:uuid:${rxId}`,
        resource: {
          resourceType: 'MedicationRequest',
          id: rxId,
          status: 'active',
          intent: 'order',
          medicationCodeableConcept: { text: rx.medication },
          subject: { reference: `Patient/${patientRefId}` },
          encounter: { reference: `Encounter/${encounter.id}` },
          dosageInstruction: [
            {
              text: `${rx.dosage} ${rx.frequency}${durationSegment}${instructionsSegment}`.trim(),
            },
          ],
        },
      });
    });

    const compositionId = `composition-${version.id}`;
    entries.push({
      fullUrl: `urn:uuid:${compositionId}`,
      resource: {
        resourceType: 'Composition',
        id: compositionId,
        status: 'final',
        type: {
          coding: [{ system: 'http://loinc.org', code: '11506-3', display: 'Progress Note' }],
          text: 'Clinical Progress Note (SOAP)',
        },
        subject: { reference: `Patient/${patientRefId}` },
        encounter: { reference: `Encounter/${encounter.id}` },
        author: version.approvedBy ? [{ reference: `Practitioner/${version.approvedBy}` }] : [],
        date: version.approvedAt || timestamp,
        title: 'MedScribeAI Approved Clinical SOAP Note',
        identifier: {
          system: 'urn:medscribe:note-version-sha256',
          value: version.contentSha256,
        },
        section: [
          {
            title: 'Subjective',
            code: { coding: [{ system: 'http://loinc.org', code: '61150-0' }] },
            text: {
              status: 'generated',
              div: `<div xmlns="http://www.w3.org/1999/xhtml"><p>${soap.subjective.chief_complaint}</p><p>${soap.subjective.history_of_present_illness}</p></div>`,
            },
          },
          {
            title: 'Objective',
            code: { coding: [{ system: 'http://loinc.org', code: '61149-2' }] },
            text: {
              status: 'generated',
              div: `<div xmlns="http://www.w3.org/1999/xhtml"><p>${soap.objective.vital_signs}</p><p>${soap.objective.physical_exam}</p></div>`,
            },
          },
          {
            title: 'Assessment',
            code: { coding: [{ system: 'http://loinc.org', code: '51848-0' }] },
            text: {
              status: 'generated',
              div: `<div xmlns="http://www.w3.org/1999/xhtml"><p>${soap.assessment.primary_diagnosis}</p><p>${soap.assessment.clinical_summary}</p></div>`,
            },
          },
          {
            title: 'Plan',
            code: { coding: [{ system: 'http://loinc.org', code: '18776-5' }] },
            text: {
              status: 'generated',
              div: `<div xmlns="http://www.w3.org/1999/xhtml"><p>${soap.plan.patient_education}</p><p>${soap.plan.follow_up}</p></div>`,
            },
          },
        ],
      },
    });

    await this.audit.log({
      clinicId: encounter.clinicId,
      actorUserId: actor.sub,
      actorRole: actor.role,
      action: 'export.fhir_r4',
      resourceType: 'soap_note_version',
      resourceId: version.id,
      metadata: {
        encounterId: encounter.id,
        versionNumber: version.versionNumber,
        contentSha256: version.contentSha256,
      },
      clientIp,
    });

    return {
      resourceType: 'Bundle' as const,
      id: bundleId,
      type: 'collection' as const,
      timestamp,
      entry: entries,
    };
  }
}
