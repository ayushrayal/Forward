import { Router } from 'express';
import { validate } from '../../shared/middleware/validate.js';
import { createDeviceController } from './device.controller.js';
import { deviceIdParamsSchema, directRouteVerifySchema, heartbeatSchema, renameDeviceSchema } from './device.schemas.js';

/** All device-management routes require a paired-device credential. */
export function createDeviceRoutes({ deviceService, reachabilityService, authenticate }) {
  const router = Router();
  const controller = createDeviceController({ deviceService, reachabilityService });
  const params = validate({ params: deviceIdParamsSchema });

  router.use(authenticate);

  router.get('/', controller.list);
  router.get('/me', controller.me);
  router.post('/heartbeat', validate({ body: heartbeatSchema }), controller.heartbeat);
  router.get('/:id', params, controller.get);
  router.patch('/:id', validate({ params: deviceIdParamsSchema, body: renameDeviceSchema }), controller.rename);
  router.delete('/:id', params, controller.remove);
  router.post('/:id/probe', params, controller.probe);
  router.post('/:id/direct-route/challenge', params, controller.directRouteChallenge);
  router.post(
    '/:id/direct-route/verify',
    validate({ params: deviceIdParamsSchema, body: directRouteVerifySchema }),
    controller.directRouteVerify,
  );

  return router;
}
