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
        const encounterId =
          typeof req.query.encounterId === 'string' && req.query.encounterId.trim()
            ? req.query.encounterId.trim()
            : undefined;
        const result = await auditService.list(req.params.clinicId, limit, offset);
        const filteredLogs = encounterId
          ? result.logs.filter(
              (log) =>
                log.resourceId === encounterId ||
                log.metadataJson?.encounterId === encounterId
            )
          : result.logs;
        res.json({
          logs: filteredLogs,
          events: filteredLogs,
          total: encounterId ? filteredLogs.length : result.total,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
