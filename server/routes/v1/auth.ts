import { Router } from 'express';
import { AuthenticatedRequest, createAuthMiddleware } from '../../middleware/auth';
import { AuthService } from '../../services/authService';
import { LoginRequestSchema } from '../../types/auth';
import { parseBody } from '../validate';

export function createAuthRouter(
  authService: AuthService,
  authMw: ReturnType<typeof createAuthMiddleware>
): Router {
  const router = Router();

  router.post('/api/v1/auth/login', async (req, res, next) => {
    try {
      const body = parseBody(LoginRequestSchema, req.body);
      const session = await authService.login(body.email, body.password, req.ip);
      res.json(session);
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/v1/auth/logout', authMw.requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      await authService.logout(req.auth!, req.ip);
      res.json({ revoked: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/api/v1/auth/me', authMw.requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const profile = await authService.getMe(req.auth!.sub);
      res.json(profile);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
