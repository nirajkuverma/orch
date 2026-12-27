import { Router } from 'express';
import * as cookie from 'cookie';
import { z } from 'zod';
import { badRequest } from '@orch/shared';
import { loadEnv } from '../../../config/env.js';
import { asyncHandler } from '../../middleware/common.js';
import { createSession, destroySession } from '../../../domain/auth/sessions.js';
import { requireAuth } from '../middleware.js';

const LoginBody = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export function authRoutes(): Router {
  const r = Router();
  const env = loadEnv();

  function setSessionCookie(res: import('express').Response, sid: string): void {
    res.setHeader(
      'Set-Cookie',
      cookie.serialize(env.SESSION_COOKIE_NAME, sid, {
        httpOnly: true,
        secure: env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: env.SESSION_TTL_HOURS * 3600,
      }),
    );
  }

  r.post(
    '/auth/login',
    asyncHandler(async (req, res) => {
      const parsed = LoginBody.safeParse(req.body);
      if (!parsed.success) throw badRequest('invalid_request', 'Invalid login body');
      const user = await req.services.auth.login(parsed.data.email, parsed.data.password);
      const { sid, csrfToken } = await createSession(req.services.db, user.id);
      setSessionCookie(res, sid);
      res.json({ ok: true, user, csrfToken });
    }),
  );

  r.post(
    '/auth/logout',
    requireAuth,
    asyncHandler(async (req, res) => {
      await destroySession(req.services.db, req.auth!.sid);
      res.setHeader(
        'Set-Cookie',
        cookie.serialize(env.SESSION_COOKIE_NAME, '', {
          httpOnly: true,
          secure: env.NODE_ENV === 'production',
          sameSite: 'lax',
          path: '/',
          maxAge: 0,
        }),
      );
      res.json({ ok: true });
    }),
  );

  r.get(
    '/me',
    requireAuth,
    asyncHandler(async (req, res) => {
      const memberships = await req.services.auth.membershipsOf(req.auth!.user.id);
      res.json({
        ok: true,
        user: req.auth!.user,
        csrfToken: req.auth!.csrfToken,
        memberships,
      });
    }),
  );

  return r;
}
