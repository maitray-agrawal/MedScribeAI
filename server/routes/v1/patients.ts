import { Router } from 'express';
import { AuthenticatedRequest, createAuthMiddleware } from '../../middleware/auth';
import { PatientsService } from '../../services/patientsService';
import { PatientCreateSchema, PatientPatchSchema } from '../../types/api';
import { parseBody } from '../validate';

export function createPatientsRouter(
  patientsService: PatientsService,
  authMw: ReturnType<typeof createAuthMiddleware>
): Router {
  const router = Router();

  router.get(
    '/api/v1/clinics/:clinicId/patients',
    authMw.requireAuth,
    authMw.requireRole('super_admin', 'clinic_admin', 'doctor', 'receptionist', 'patient'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        authMw.assertClinicAccess(req, req.params.clinicId);
        const q = typeof req.query.q === 'string' ? req.query.q : undefined;
        const patients = await patientsService.list(req.params.clinicId, req.auth!, q);
        res.json({ patients });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/api/v1/clinics/:clinicId/patients',
    authMw.requireAuth,
    authMw.requireRole('super_admin', 'clinic_admin', 'doctor', 'receptionist'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        authMw.assertClinicAccess(req, req.params.clinicId);
        const raw =
          req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
        const normalizedBody = {
          ...raw,
          fullName: raw.fullName ?? raw.name,
          dobOrAge: raw.dobOrAge ?? (raw.age !== undefined ? String(raw.age) : undefined),
        };
        const body = parseBody(PatientCreateSchema, normalizedBody);
        const patient = await patientsService.create(
          req.params.clinicId,
          { ...body, dobOrAge: String(body.dobOrAge) },
          req.auth!,
          req.ip
        );
        res.status(201).json(patient);
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    '/api/v1/patients/:patientId',
    authMw.requireAuth,
    authMw.requireRole('super_admin', 'clinic_admin', 'doctor', 'receptionist', 'patient'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const patient = await patientsService.getById(req.params.patientId, req.auth!, req.ip);
        res.json(patient);
      } catch (err) {
        next(err);
      }
    }
  );

  router.patch(
    '/api/v1/patients/:patientId',
    authMw.requireAuth,
    authMw.requireRole('super_admin', 'clinic_admin', 'doctor', 'receptionist'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const patch = parseBody(PatientPatchSchema, req.body);
        const updated = await patientsService.update(
          req.params.patientId,
          {
            ...patch,
            dobOrAge: patch.dobOrAge !== undefined ? String(patch.dobOrAge) : undefined,
          },
          req.auth!,
          req.ip
        );
        res.json(updated);
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
