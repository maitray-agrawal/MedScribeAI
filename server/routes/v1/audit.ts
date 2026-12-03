import { Router } from 'express';
import { AuthenticatedRequest, createAuthMiddleware } from '../../middleware/auth';
import { AuditService } from '../../services/auditService';

export function createAuditRouter(
  auditService: AuditService,
  authMw: ReturnType<typeof createAuthMiddleware>
): Router {
  const router = Router();

  router.get(
    '/api/v1/clinics/:clinicId/audit-logs',
    authMw.requireAuth,
    authMw.requireRole('super_admin', 'clinic_admin'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        authMw.assertClinicAccess(req, req.params.clinicId);
        const limit = Number.parseInt(String(req.query.limit || '50'), 10) || 50;
        const offset = Number.parseInt(String(req.query.offset || '0'), 10) || 0;
        const result = await auditService.list(req.params.clinicId, limit, offset);
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
