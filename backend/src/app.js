import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { createAuthRoutes } from './features/auth/auth.routes.js';
import { createDeviceRoutes } from './features/devices/device.routes.js';
import { createDiscoveryRoutes } from './features/discovery/discovery.routes.js';
import { createHealthRoutes } from './features/health/health.routes.js';
import { createPairingRoutes } from './features/pairing/pairing.routes.js';
import { createAuthenticate } from './shared/middleware/authenticate.js';
import { createErrorHandler, notFoundHandler } from './shared/middleware/error-handler.js';
import { createOriginGuard } from './shared/middleware/origin-guard.js';

export function createApp({ config, logger, services, isOriginAllowed, getFrontendUrls, getNetworkInfo, classifyRequester, hubIdentity, startedAt }) {
  const { deviceService, reachabilityService, pairingService, browserSessionService } = services;
  const app = express();

  app.disable('x-powered-by');
  // Vite's dev proxy runs on the same machine and forwards the phone's IP in X-Forwarded-For.
  app.set('trust proxy', 'loopback');

  app.use(
    helmet({
      // The dashboard is served over plain HTTP on the LAN in Phase 1, so HSTS/upgrade
      // directives would break it. Everything else keeps helmet's defaults.
      strictTransportSecurity: false,
      contentSecurityPolicy: config.frontend.serveStatic
        ? {
            useDefaults: true,
            directives: { 'upgrade-insecure-requests': null, 'connect-src': ["'self'", 'http:', 'ws:'] },
          }
        : false,
      crossOriginOpenerPolicy: false,
      originAgentCluster: false,
    }),
  );

  const apiCors = cors({
    origin: (origin, callback) => callback(null, isOriginAllowed(origin)),
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Pairing-Secret', 'X-Claim-Secret'],
    maxAge: 600,
  });

  const authenticate = createAuthenticate(deviceService);
  const optionalAuthenticate = createAuthenticate(deviceService, { optional: true });

  const api = express.Router();
  api.use(apiCors);
  api.use(createOriginGuard(isOriginAllowed));
  api.use(express.json({ limit: '16kb' }));

  api.use('/health', createHealthRoutes({ config, startedAt }));
  api.use('/discovery', createDiscoveryRoutes({ hubIdentity, config, deviceService, getFrontendUrls, getNetworkInfo, classifyRequester }));
  const pairingRoutes = createPairingRoutes({ pairingService, optionalAuthenticate, config });
  api.use('/pairing', pairingRoutes);
  api.use('/auth', createAuthRoutes({ browserSessionService, deviceService, authenticate }));
  api.use('/devices', createDeviceRoutes({ deviceService, reachabilityService, authenticate }));
  api.use(notFoundHandler);

  app.use('/api', api);

  // Optional single-port mode: serve the built dashboard from the hub (SERVE_FRONTEND=true).
  if (config.frontend.serveStatic) {
    const indexFile = path.join(config.frontend.distDir, 'index.html');
    if (fs.existsSync(indexFile)) {
      app.use(express.static(config.frontend.distDir, { index: false, maxAge: '1h' }));
      app.get(/^\/(?!api\/|socket\.io\/).*/, (_req, res) => res.sendFile(indexFile));
      logger.info('Serving built frontend from the hub');
    } else {
      logger.warn('SERVE_FRONTEND=true but frontend/dist is missing. Run "npm run build" first.');
    }
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  app.locals.rateLimiters = pairingRoutes.limiters;
  return app;
}
