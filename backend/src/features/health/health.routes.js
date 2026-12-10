import { Router } from 'express';
import { sendSuccess } from '../../shared/http/api-response.js';

/** Public liveness check. Deliberately reveals nothing about paired devices. */
export function createHealthRoutes({ config, startedAt }) {
  const router = Router();
  router.get('/', (_req, res) =>
    sendSuccess(res, {
      message: 'Forward hub is healthy',
      data: {
        status: 'ok',
        service: 'forward-backend',
        version: config.version,
        hubName: config.hubName,
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        time: new Date().toISOString(),
      },
    }),
  );
  return router;
}
