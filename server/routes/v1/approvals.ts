import { Router } from 'express';
import { AuthenticatedRequest, createAuthMiddleware } from '../../middleware/auth';
import { ApprovalsService } from '../../services/approvalsService';
import {
  ApproveNoteRequestSchema,
  DraftPatchRequestSchema,
  RejectNoteRequestSchema,
} from '../../types/api';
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
        const version = await approvalsService.patchDraftVersion(
          req.params.encounterId,
          null,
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

  router.patch(
    '/api/v1/encounters/:encounterId/versions/:versionId',
    authMw.requireAuth,
    authMw.requireRole('doctor'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const body = parseBody(DraftPatchRequestSchema, req.body);
        const version = await approvalsService.patchDraftVersion(
          req.params.encounterId,
          req.params.versionId,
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
    '/api/v1/encounters/:encounterId/versions/:versionId/edit',
    authMw.requireAuth,
    authMw.requireRole('doctor'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const body = parseBody(DraftPatchRequestSchema, req.body);
        const version = await approvalsService.createNewDraftFromVersion(
          req.params.encounterId,
          req.params.versionId,
          body,
          req.auth!,
          req.ip
        );
        res.status(201).json(version);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/api/v1/encounters/:encounterId/versions/:versionId/submit-review',
    authMw.requireAuth,
    authMw.requireRole('doctor', 'clinic_admin'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const version = await approvalsService.submitForReview(
          req.params.encounterId,
          req.params.versionId,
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

  router.post(
    '/api/v1/encounters/:encounterId/reject',
    authMw.requireAuth,
    authMw.requireRole('doctor'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const body = parseBody(RejectNoteRequestSchema, req.body);
        const rejected = await approvalsService.rejectVersion(
          req.params.encounterId,
          body,
          req.auth!,
          req.ip
        );
        res.json(rejected);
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

  router.get(
    '/api/v1/encounters/:encounterId/approvals',
    authMw.requireAuth,
    authMw.requireRole('super_admin', 'clinic_admin', 'doctor'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const approvals = await approvalsService.listApprovals(req.params.encounterId, req.auth!);
        res.json({ approvals });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
