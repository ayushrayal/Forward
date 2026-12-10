import http from 'node:http';
import { createApp } from './app.js';
import { BrowserSessionService } from './features/auth/browser-session.service.js';
import { DeviceRepository } from './features/devices/device.repository.js';
import { DeviceService } from './features/devices/device.service.js';
import { PresenceService } from './features/devices/presence.service.js';
import { ReachabilityService } from './features/devices/reachability.service.js';
import { loadHubIdentity } from './features/discovery/hub-identity.js';
import { startMdnsAdvertiser } from './features/discovery/mdns-advertiser.js';
import { PairingService } from './features/pairing/pairing.service.js';
import { createSocketServer } from './features/realtime/socket-server.js';
import { createOriginPolicy } from './shared/middleware/origin-guard.js';
import { createLogger } from './shared/utils/logger.js';
import { listLanAddresses } from './shared/utils/network.js';

/**
 * Wires every service together. Used by server.js and by the automated tests (which
 * pass a temporary data dir, port 0 and short timeouts).
 */
export async function createHub({ config, logger = createLogger({ level: config.logLevel, name: 'hub' }), now, fetchImpl } = {}) {
  const clock = now ?? (() => Date.now());
  const startedAt = clock();
  const hubIdentity = await loadHubIdentity({ dataDir: config.dataDir, logger: logger.child('identity') });

  const repository = new DeviceRepository({
    dataDir: config.dataDir,
    logger: logger.child('registry'),
    persistDelayMs: config.presence.lastSeenPersistIntervalMs,
  });
  await repository.init();

  const reachabilityResults = new Map();
  const presence = new PresenceService({ timeoutMs: config.presence.heartbeatTimeoutMs, now: clock });
  const deviceService = new DeviceService({
    repository,
    presence,
    reachabilityResults,
    config,
    logger: logger.child('devices'),
    now: clock,
  });
  presence.onChange = (id, online) => deviceService.handlePresenceChange(id, online);

  const reachabilityService = new ReachabilityService({
    deviceService,
    results: reachabilityResults,
    config,
    logger: logger.child('reachability'),
    fetchImpl,
    now: clock,
  });

  let boundPort = config.port;
  const getFrontendUrls = () => {
    if (config.frontend.publicUrl) return [config.frontend.publicUrl.replace(/\/$/, '')];
    const port = config.frontend.serveStatic ? boundPort : config.frontend.publicPort;
    return listLanAddresses()
      .filter((candidate) => !candidate.virtual)
      .map((candidate) => `http://${candidate.address}:${port}`);
  };

  const pairingService = new PairingService({
    deviceService,
    config,
    logger: logger.child('pairing'),
    hubIdentity,
    getFrontendUrls,
    now: clock,
  });
  const browserSessionService = new BrowserSessionService({ deviceService, config, now: clock });

  const isOriginAllowed = createOriginPolicy(config);
  const services = { repository, presence, deviceService, reachabilityService, pairingService, browserSessionService };
  const app = createApp({ config, logger, services, isOriginAllowed, getFrontendUrls, hubIdentity, startedAt });
  const httpServer = http.createServer(app);
  const realtime = createSocketServer({
    httpServer,
    config,
    deviceService,
    isOriginAllowed,
    hubIdentity,
    logger: logger.child('socket'),
  });

  let sweepTimer = null;
  let mdns = null;

  return {
    app,
    httpServer,
    io: realtime.io,
    services,
    hubIdentity,
    getFrontendUrls,
    get port() {
      return boundPort;
    },

    async start() {
      await new Promise((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(config.port, config.host, () => {
          httpServer.off('error', reject);
          resolve();
        });
      });
      boundPort = httpServer.address().port;
      sweepTimer = setInterval(() => presence.sweep(), config.presence.sweepIntervalMs);
      sweepTimer.unref?.();
      pairingService.start();
      reachabilityService.start();
      mdns = startMdnsAdvertiser({ config, hubIdentity, port: boundPort, logger: logger.child('mdns') });
      return boundPort;
    },

    async stop() {
      if (sweepTimer) clearInterval(sweepTimer);
      pairingService.stop();
      reachabilityService.stop();
      await mdns?.stop();
      await realtime.close();
      if (httpServer.listening) await new Promise((resolve) => httpServer.close(() => resolve()));
      await repository.close();
    },
  };
}
