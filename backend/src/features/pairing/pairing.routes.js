import { Router } from 'express';
import { validate } from '../../shared/middleware/validate.js';
import { createRateLimiter } from '../../shared/middleware/rate-limit.js';
import { createPairingController } from './pairing.controller.js';
import { claimParamsSchema, claimSchema, confirmSchema, createSessionSchema, sessionParamsSchema } from './pairing.schemas.js';

export function createPairingRoutes({ pairingService, optionalAuthenticate, config }) {
  const router = Router();
  const controller = createPairingController({ pairingService });

  const claimLimiter = createRateLimiter({
    windowMs: config.rateLimit.pairingWindowMs,
    max: config.rateLimit.pairingClaimMax,
    keyPrefix: 'claim',
  });
  const createLimiter = createRateLimiter({
    windowMs: config.rateLimit.pairingWindowMs,
    max: config.rateLimit.pairingCreateMax,
    keyPrefix: 'create',
  });

  // PC Agent side (authenticated by the per-session secret header).
  router.post('/sessions', createLimiter, validate({ body: createSessionSchema }), controller.createSession);
  router.get('/sessions/:sessionId', validate({ params: sessionParamsSchema }), controller.getSession);
  router.post(
    '/sessions/:sessionId/confirm',
    validate({ params: sessionParamsSchema, body: confirmSchema }),
    controller.confirm,
  );
  router.delete('/sessions/:sessionId', validate({ params: sessionParamsSchema }), controller.cancel);

  // Phone side. A phone that's already paired sends its token so it keeps the same device ID.
  router.post('/claim', claimLimiter, optionalAuthenticate, validate({ body: claimSchema }), controller.claim);
  router.get('/claims/:claimId', validate({ params: claimParamsSchema }), controller.getClaim);

  router.limiters = { claimLimiter, createLimiter };
  return router;
}
