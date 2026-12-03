import { ClinicalStore } from '../db/store';
import { HttpError } from '../middleware/security';
import { SessionClaims } from '../types/auth';
import { AuditService } from './auditService';
import { buildApprovedFhirR4Bundle, validateFhirR4Bundle } from './fhirExport';

export class FhirExportService {
  constructor(
    private readonly store: ClinicalStore,
    private readonly audit: AuditService
  ) {}

  async exportApprovedVersion(
    encounterId: string,
    versionId: string,
    actor: SessionClaims,
    clientIp?: string,
    doctorOrderedMedications: string[] = []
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

    let version = null;
    if (versionId === 'latest') {
      const versions = await this.store.listNoteVersions(encounter.id);
      version =
        versions.length > 0
          ? [...versions].sort((a, b) => b.versionNumber - a.versionNumber)[0]
          : null;
    } else {
      version = await this.store.getNoteVersion(versionId);
    }

    if (!version || version.encounterId !== encounter.id) {
      throw new HttpError(404, 'Note version not found for encounter', 'VALIDATION_ERROR');
    }

    if (version.status !== 'approved') {
      throw new HttpError(
        409,
        'Only doctor-approved note versions can be exported to FHIR R4',
        'NOT_APPROVED'
      );
    }

    const [patient, clinic, billingSuggestions] = await Promise.all([
      this.store.getPatient(encounter.patientId),
      this.store.getClinic(encounter.clinicId),
      this.store.getBillingSuggestions(version.id),
    ]);

    const bundle = buildApprovedFhirR4Bundle({
      encounter,
      version,
      patient,
      clinic,
      billingSuggestions,
      doctorOrderedMedications,
    });

    const validation = validateFhirR4Bundle(bundle);
    if (!validation.valid) {
      throw new HttpError(
        500,
        `FHIR R4 bundle failed validation (${validation.errors.length} error(s))`,
        'VALIDATION_ERROR'
      );
    }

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
        fhirEntryCount: bundle.entry.length,
      },
      clientIp,
    });

    return bundle;
  }
}
