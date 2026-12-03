import { Router } from 'express';
import { AuthenticatedRequest, createAuthMiddleware } from '../../middleware/auth';
import { FhirExportService } from '../../services/fhirExportService';

export function createExportsRouter(
  fhirExportService: FhirExportService,
  authMw: ReturnType<typeof createAuthMiddleware>
): Router {
  const router = Router();

  router.get(
    '/api/v1/encounters/:encounterId/versions/:versionId/fhir',
    authMw.requireAuth,
    authMw.requireRole('clinic_admin', 'doctor', 'patient'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const bundle = await fhirExportService.exportApprovedVersion(
          req.params.encounterId,
          req.params.versionId,
          req.auth!,
          req.ip
        );
        res.json(bundle);
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
