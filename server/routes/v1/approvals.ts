import { Router } from 'express';
import { AuthenticatedRequest, createAuthMiddleware } from '../../middleware/auth';
import { ApprovalsService } from '../../services/approvalsService';
import { ApproveNoteRequestSchema, DraftPatchRequestSchema } from '../../types/api';
import { parseBody } from '../validate';

export function createApprovalsRouter(
  approvalsService: ApprovalsService,
  authMw: ReturnType<typeof createAuthMiddleware>
): Router {
  const router = Router();

  router.patch(
    '/api/v1/encounters/:encounterId/draft',
    authMw.requireAuth,
    authMw.requireRole('doctor'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const body = parseBody(DraftPatchRequestSchema, req.body);
        const version = await approvalsService.editDraft(
          req.params.encounterId,
          body,
          req.auth!,
          req.ip
        );
        res.json(version);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/api/v1/encounters/:encounterId/approve',
    authMw.requireAuth,
    authMw.requireRole('doctor'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const body = parseBody(ApproveNoteRequestSchema, req.body);
        const approved = await approvalsService.approveVersion(
          req.params.encounterId,
          body,
          req.auth!,
          req.ip
        );
        res.json(approved);
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    '/api/v1/encounters/:encounterId/versions',
    authMw.requireAuth,
    authMw.requireRole('super_admin', 'clinic_admin', 'doctor', 'receptionist', 'patient'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const versions = await approvalsService.listVersions(req.params.encounterId, req.auth!);
        const visible =
          req.auth!.role === 'patient'
            ? versions.filter((v) => v.status === 'approved')
            : versions;
        res.json({ versions: visible });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
