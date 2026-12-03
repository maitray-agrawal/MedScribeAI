import { Router } from 'express';
import { ConflictError } from '../../db/memoryStore';
import { ClinicalStore } from '../../db/store';
import { AuthenticatedRequest, createAuthMiddleware } from '../../middleware/auth';
import { HttpError } from '../../middleware/security';
import { AuditService } from '../../services/auditService';
import { AuthService } from '../../services/authService';
import { ClinicPatchSchema } from '../../types/api';
import { CreateUserRequestSchema, UpdateUserRequestSchema } from '../../types/auth';
import { parseBody } from '../validate';

export function createClinicsRouter(
  store: ClinicalStore,
  authService: AuthService,
  audit: AuditService,
  authMw: ReturnType<typeof createAuthMiddleware>
): Router {
  const router = Router();

  router.get(
    '/api/v1/clinics/:clinicId',
    authMw.requireAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        authMw.assertClinicAccess(req, req.params.clinicId);
        const clinic = await store.getClinic(req.params.clinicId);
        if (!clinic) throw new HttpError(404, 'Clinic not found', 'NOT_FOUND');
        res.json(clinic);
      } catch (err) {
        next(err);
      }
    }
  );

  router.patch(
    '/api/v1/clinics/:clinicId',
    authMw.requireAuth,
    authMw.requireRole('super_admin', 'clinic_admin'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        authMw.assertClinicAccess(req, req.params.clinicId);
        const patch = parseBody(ClinicPatchSchema, req.body);
        const updated = await store.updateClinic(req.params.clinicId, patch);
        if (!updated) throw new HttpError(404, 'Clinic not found', 'NOT_FOUND');
        await audit.log({
          clinicId: updated.id,
          actorUserId: req.auth!.sub,
          actorRole: req.auth!.role,
          action: 'clinic.update',
          resourceType: 'clinic',
          resourceId: updated.id,
          metadata: { updatedFields: Object.keys(patch) },
          clientIp: req.ip,
        });
        res.json(updated);
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    '/api/v1/clinics/:clinicId/users',
    authMw.requireAuth,
    authMw.requireRole('super_admin', 'clinic_admin'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        authMw.assertClinicAccess(req, req.params.clinicId);
        const users = await store.listClinicUsers(req.params.clinicId);
        res.json({ users });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/api/v1/clinics/:clinicId/users',
    authMw.requireAuth,
    authMw.requireRole('super_admin', 'clinic_admin'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        authMw.assertClinicAccess(req, req.params.clinicId);
        const body = parseBody(CreateUserRequestSchema, req.body);
        const created = await authService.createClinicUser(
          req.params.clinicId,
          body,
          req.auth!,
          req.ip
        );
        res.status(201).json(created);
      } catch (err) {
        if (err instanceof ConflictError) {
          next(new HttpError(409, err.message, err.code));
          return;
        }
        next(err);
      }
    }
  );

  router.patch(
    '/api/v1/clinics/:clinicId/users/:userId',
    authMw.requireAuth,
    authMw.requireRole('super_admin', 'clinic_admin'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        authMw.assertClinicAccess(req, req.params.clinicId);
        const patch = parseBody(UpdateUserRequestSchema, req.body);
        const updated = await store.updateUser(req.params.clinicId, req.params.userId, patch);
        if (!updated) throw new HttpError(404, 'User not found in clinic', 'NOT_FOUND');
        await audit.log({
          clinicId: req.params.clinicId,
          actorUserId: req.auth!.sub,
          actorRole: req.auth!.role,
          action: 'user.update',
          resourceType: 'user',
          resourceId: updated.id,
          metadata: { updatedFields: Object.keys(patch) },
          clientIp: req.ip,
        });
        res.json(updated);
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
