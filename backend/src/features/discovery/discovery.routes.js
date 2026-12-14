import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../shared/errors/app-error.js';
import { sendSuccess } from '../../shared/http/api-response.js';
import { hmacHex } from '../../shared/utils/crypto.js';
import { validate } from '../../shared/middleware/validate.js';
import { deviceIdParamsSchema } from '../devices/device.schemas.js';

const verifySchema = z.object({
  deviceId: deviceIdParamsSchema.shape.id,
  challenge: z.string().regex(/^[a-f0-9]{32}$/),
});

/** Hub proves to a PC Agent that it holds the agent's credential hash before the agent sends its token. */
export function hubProof(tokenHash, challenge) {
  return hmacHex(tokenHash, `hub:${challenge}`);
}

export function createDiscoveryRoutes({ hubIdentity, config, deviceService, getFrontendUrls, getNetworkInfo, classifyRequester }) {
  const router = Router();

  // Public, non-sensitive: lets an agent confirm that an address really is a Forward hub.
  router.get('/', (_req, res) =>
    sendSuccess(res, {
      message: 'Forward hub',
      data: {
        service: 'forward-hub',
        hubId: hubIdentity.hubId,
        hubName: config.hubName,
        version: config.version,
        apiVersion: 1,
        frontendUrls: getFrontendUrls(),
        ...getNetworkInfo(),
        heartbeatIntervalMs: config.presence.heartbeatIntervalMs,
      },
    }),
  );

  /**
   * UI hint only — never authentication. Tells a signed-out browser whether its request comes from
   * a PC (this hub's own machine, or the LAN address a paired PC Agent reported), so the dashboard
   * can offer "Open Forward dashboard on this PC" instead of the phone-pairing screen. Signing in
   * still requires the one-time ticket from that PC's agent. No names or IDs are returned.
   */
  router.get('/whoami', (req, res) =>
    sendSuccess(res, { message: 'Requester classification (UI hint only)', data: classifyRequester(req.ip) }),
  );

  router.post('/verify', validate({ body: verifySchema }), (req, res) => {
    const { deviceId, challenge } = req.validated.body;
    const device = deviceService.getRaw(deviceId);
    const credential = device?.credentials.find((c) => c.kind === 'agent');
    if (!credential) throw AppError.notFound('Unknown device for this hub');
    return sendSuccess(res, {
      message: 'Hub proof',
      data: { hubId: hubIdentity.hubId, proof: hubProof(credential.tokenHash, challenge) },
    });
  });

  return router;
}
