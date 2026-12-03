import { Router } from 'express';
import { AuthenticatedRequest, createAuthMiddleware } from '../../middleware/auth';
import { EncountersService } from '../../services/encountersService';
import { EncounterCreateSchema } from '../../types/api';
import { EncounterStatus } from '../../types/clinical';
import { parseBody } from '../validate';

export function createEncountersRouter(
  encountersService: EncountersService,
  authMw: ReturnType<typeof createAuthMiddleware>
): Router {
  const router = Router();

  router.get(
    '/api/v1/clinics/:clinicId/encounters',
    authMw.requireAuth,
    authMw.requireRole('super_admin', 'clinic_admin', 'doctor', 'receptionist'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        authMw.assertClinicAccess(req, req.params.clinicId);
        const status =
          typeof req.query.status === 'string'
            ? (req.query.status as EncounterStatus)
            : undefined;
        const patientId =
          typeof req.query.patientId === 'string' ? req.query.patientId : undefined;
        const encounters = await encountersService.list(req.params.clinicId, {
          status,
          patientId,
        });
        res.json({ encounters });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/api/v1/clinics/:clinicId/encounters',
    authMw.requireAuth,
    authMw.requireRole('clinic_admin', 'doctor', 'receptionist'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        authMw.assertClinicAccess(req, req.params.clinicId);
        const body = parseBody(EncounterCreateSchema, req.body);
        const encounter = await encountersService.create(
          req.params.clinicId,
          body,
          req.auth!,
          req.ip
        );
        res.status(201).json(encounter);
      } catch (err) {
        next(err);
      }
    }
  );

  router.delete(
    '/api/v1/encounters/:encounterId',
    authMw.requireAuth,
    authMw.requireRole('clinic_admin', 'doctor'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        await encountersService.deleteEncounter(
          req.params.encounterId,
          req.auth!,
          req.ip
        );
        res.status(204).send();
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    '/api/v1/encounters/:encounterId',
    authMw.requireAuth,
    authMw.requireRole('super_admin', 'clinic_admin', 'doctor', 'receptionist', 'patient'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const detail = await encountersService.getDetail(req.params.encounterId, req.auth!, req.ip);
        // Patient role cannot read internal AI draft uncertainty/evidence until approved
        if (req.auth!.role === 'patient') {
          const approvedVersions = detail.versions.filter((v) => v.status === 'approved');
          res.json({
            encounter: detail.encounter,
            patient: detail.patient,
            transcripts: [],
            versions: approvedVersions,
            evidenceSpans: [],
            safetyAlerts: [],
            billingSuggestions: [],
          });
          return;
        }
        res.json(detail);
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
