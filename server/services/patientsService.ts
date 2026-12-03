import { ClinicalStore } from '../db/store';
import { HttpError } from '../middleware/security';
import { SessionClaims } from '../types/auth';
import { PatientRecord } from '../types/clinical';
import { AuditService } from './auditService';

export class PatientsService {
  constructor(
    private readonly store: ClinicalStore,
    private readonly audit: AuditService
  ) {}

  async list(clinicId: string, actor: SessionClaims, query?: string): Promise<PatientRecord[]> {
    const patients = await this.store.listPatients(clinicId, query);
    if (actor.role === 'patient') {
      return patients.filter((p) => p.userId === actor.sub);
    }
    return patients;
  }

  async getById(patientId: string, actor: SessionClaims, clientIp?: string): Promise<PatientRecord> {
    const patient = await this.store.getPatient(patientId);
    if (!patient) {
      throw new HttpError(404, 'Patient not found', 'VALIDATION_ERROR');
    }
    if (actor.role !== 'super_admin' && patient.clinicId !== actor.clinicId) {
      throw new HttpError(403, 'Cross-clinic patient access is forbidden', 'FORBIDDEN');
    }
    if (actor.role === 'patient' && patient.userId !== actor.sub) {
      throw new HttpError(403, 'Patient cannot access another patient record', 'FORBIDDEN');
    }
    await this.audit.log({
      clinicId: patient.clinicId,
      actorUserId: actor.sub,
      actorRole: actor.role,
      action: 'patient.read',
      resourceType: 'patient',
      resourceId: patient.id,
      clientIp,
    });
    return patient;
  }

  async create(
    clinicId: string,
    input: {
      userId?: string;
      mrn?: string;
      fullName: string;
      dobOrAge: string;
      sex?: string;
      medicalHistory?: string;
      currentMedications?: string;
      knownAllergies?: string;
    },
    actor: SessionClaims,
    clientIp?: string
  ): Promise<PatientRecord> {
    const patient = await this.store.createPatient({
      clinicId,
      userId: input.userId ?? null,
      mrn: input.mrn ?? null,
      fullName: input.fullName,
      dobOrAge: input.dobOrAge,
      sex: input.sex ?? null,
      medicalHistory: input.medicalHistory ?? null,
      currentMedications: input.currentMedications ?? null,
      knownAllergies: input.knownAllergies ?? null,
    });
    await this.audit.log({
      clinicId,
      actorUserId: actor.sub,
      actorRole: actor.role,
      action: 'patient.create',
      resourceType: 'patient',
      resourceId: patient.id,
      clientIp,
    });
    return patient;
  }

  async update(
    patientId: string,
    patch: Partial<{
      userId: string;
      mrn: string;
      fullName: string;
      dobOrAge: string;
      sex: string;
      medicalHistory: string;
      currentMedications: string;
      knownAllergies: string;
    }>,
    actor: SessionClaims,
    clientIp?: string
  ): Promise<PatientRecord> {
    const existing = await this.getById(patientId, actor);
    const updated = await this.store.updatePatient(patientId, patch);
    if (!updated) {
      throw new HttpError(404, 'Patient not found', 'VALIDATION_ERROR');
    }
    await this.audit.log({
      clinicId: existing.clinicId,
      actorUserId: actor.sub,
      actorRole: actor.role,
      action: 'patient.update',
      resourceType: 'patient',
      resourceId: updated.id,
      metadata: { updatedFields: Object.keys(patch) },
      clientIp,
    });
    return updated;
  }
}
