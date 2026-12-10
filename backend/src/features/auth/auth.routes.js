import { Router } from 'express';
import { z } from 'zod';
import { sendSuccess } from '../../shared/http/api-response.js';
import { requireCredentialKind } from '../../shared/middleware/authenticate.js';
import { createRateLimiter } from '../../shared/middleware/rate-limit.js';
import { validate } from '../../shared/middleware/validate.js';

const redeemSchema = z.object({ ticket: z.string().regex(/^[A-Za-z0-9_-]{20,200}$/) });

export function createAuthRoutes({ browserSessionService, deviceService, authenticate }) {
  const router = Router();
  const redeemLimiter = createRateLimiter({ windowMs: 60_000, max: 20, keyPrefix: 'ticket' });

  // PC Agent asks for a one-time dashboard sign-in ticket for this PC.
  router.post('/browser-tickets', authenticate, requireCredentialKind('agent'), (req, res) => {
    const data = browserSessionService.createTicket(req.auth.device.id);
    return sendSuccess(res, { status: 201, message: 'Browser sign-in ticket issued', data });
  });

  // Browser exchanges the ticket for its own credential bound to the PC device.
  router.post('/browser-session', redeemLimiter, validate({ body: redeemSchema }), async (req, res) => {
    const data = await browserSessionService.redeem(req.validated.body.ticket);
    return sendSuccess(res, { status: 201, message: 'Browser signed in', data });
  });

  // Revokes only the credential making the request (e.g. "sign this browser out").
  router.delete('/session', authenticate, async (req, res) => {
    await deviceService.revokeCredential(req.auth.device.id, req.auth.credential.id);
    return sendSuccess(res, { message: 'This browser has been signed out', data: { deviceId: req.auth.device.id } });
  });

  return router;
}
