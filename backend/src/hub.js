import http from 'node:http';
import { createApp } from './app.js';
import { BrowserSessionService } from './features/auth/browser-session.service.js';
import { DeviceRepository } from './features/devices/device.repository.js';
import { DeviceService } from './features/devices/device.service.js';
import { PresenceService } from './features/devices/presence.service.js';
import { ReachabilityService } from './features/devices/reachability.service.js';
import { loadHubIdentity } from './features/discovery/hub-identity.js';
import { startMdnsAdvertiser } from './features/discovery/mdns-advertiser.js';
import { NetworkMonitor } from './features/discovery/network-monitor.js';
import { PairingService } from './features/pairing/pairing.service.js';
import { createSocketServer } from './features/realtime/socket-server.js';
import { createOriginPolicy } from './shared/middleware/origin-guard.js';
import { createLogger } from './shared/utils/logger.js';
import { isLoopbackHost, readNetworkSnapshot } from './shared/utils/network.js';
import { readWindowsNetworkProfiles } from './shared/utils/windows-network-profile.js';

/**
 * Wires every service together. Used by server.js and by the automated tests (which
 * pass a temporary data dir, port 0 and short timeouts).
 */
export async function createHub({
  config,
  logger = createLogger({ level: config.logLevel, name: 'hub' }),
  now,
  fetchImpl,
  readSnapshot = readNetworkSnapshot,
  readProfiles = readWindowsNetworkProfiles,
} = {}) {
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
  const networkLogger = logger.child('network');
  const networkMonitor = new NetworkMonitor({
    intervalMs: config.network.checkIntervalMs,
    logger: networkLogger,
    readSnapshot,
    readProfiles,
  });

  // Always built from the *current* interfaces (default-route interface first), never a cached or
  // hardcoded IP, and never loopback — a phone can't use localhost.
  const getFrontendUrls = () => {
    if (config.frontend.publicUrl) return [config.frontend.publicUrl.replace(/\/$/, '')];
    const port = config.frontend.serveStatic ? boundPort : config.frontend.publicPort;
    return networkMonitor.usableAddresses.map((address) => `http://${address}:${port}`);
  };
  const getBackendUrls = () => networkMonitor.usableAddresses.map((address) => `http://${address}:${boundPort}`);
  const getNetworkInfo = () => {
    const { snapshot } = networkMonitor;
    const primary = snapshot.usable[0] ?? null;
    return {
      backendUrls: getBackendUrls(),
      primaryInterface: primary ? { name: primary.interface, address: primary.address, defaultRoute: primary.primary } : null,
      networkCheckedAt: snapshot.takenAt ? new Date(snapshot.takenAt).toISOString() : null,
    };
  };

  /**
   * Is this request coming from a PC? (Hint for the signed-out dashboard; grants nothing.)
   *  - hubMachine: loopback, or one of this hub PC's own LAN addresses
   *  - pcPaired:   a paired PC Agent reported that address (null = can't tell, e.g. no LAN address)
   */
  const classifyRequester = (rawIp) => {
    const ip = String(rawIp ?? '').replace(/^::ffff:/, '');
    const hubAddresses = new Set(networkMonitor.usableAddresses);
    const hubMachine = isLoopbackHost(ip) || hubAddresses.has(ip);
    const pcAddressSets = repository
      .all()
      .filter((device) => device.type === 'windows' && device.network?.addresses?.length)
      .map((device) => new Set(device.network.addresses.map((a) => a.address)));
    const matchesPc = pcAddressSets.some((addresses) => addresses.has(ip));
    const hubPcPaired = hubMachine ? pcAddressSets.some((addresses) => [...hubAddresses].some((a) => addresses.has(a))) : false;
    let pcPaired = matchesPc || hubPcPaired;
    if (!pcPaired && hubMachine && hubAddresses.size === 0) pcPaired = null;
    return { onPc: hubMachine || matchesPc, hubMachine, pcPaired };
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
  const app = createApp({ config, logger, services, isOriginAllowed, getFrontendUrls, getNetworkInfo, classifyRequester, hubIdentity, startedAt });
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
  let mdnsRestart = Promise.resolve();

  const describe = (candidate) => `${candidate.interface} ${candidate.address}${candidate.primary ? ' (default route)' : ''}`;

  /** Logs where phones and agents can reach this hub right now. Never logs tokens or codes. */
  const reportNetwork = ({ snapshot, previous, warnings, initial }) => {
    const [primary, ...others] = snapshot.usable;
    if (!initial) {
      const before = previous?.usable.map((c) => c.address).join(', ') || 'none';
      const after = snapshot.usable.map((c) => c.address).join(', ') || 'none';
      networkLogger.warn(`Network changed: ${before} → ${after}. Device IDs are unchanged; phones must open the new dashboard URL.`);
    }
    if (!primary) {
      networkLogger.warn('No usable LAN IPv4 address. Connect this PC to Wi-Fi or the phone hotspot; phones cannot reach the hub until then.');
    } else {
      networkLogger.info(`Active interface: ${describe(primary)}`);
      networkLogger.info(`Backend reachable at: http://${primary.address}:${boundPort}  (health: /api/health)`);
      networkLogger.info(`Dashboard for phones: ${getFrontendUrls()[0]}`);
      if (others.length) networkLogger.info(`Other addresses: ${others.map(describe).join(', ')}`);
    }
    const ignored = snapshot.candidates.filter((c) => c.virtual);
    if (ignored.length) networkLogger.debug(`Ignoring virtual adapters: ${ignored.map(describe).join(', ')}`);
    for (const warning of warnings) networkLogger.warn(warning);
    if (config.frontend.publicUrl && isLoopbackHost(new URL(config.frontend.publicUrl).hostname)) {
      networkLogger.warn('PUBLIC_FRONTEND_URL points to localhost; pairing QR codes will not work from a phone.');
    }
  };

  networkMonitor.on('change', (event) => {
    reportNetwork(event);
    // Re-advertise on the new interface(s); bonjour binds to the interfaces present at start.
    mdnsRestart = mdnsRestart.then(async () => {
      await mdns?.stop();
      mdns = startMdnsAdvertiser({ config, hubIdentity, port: boundPort, logger: logger.child('mdns') });
    });
    if (!event.initial) {
      realtime.io.to('paired').emit('hub:network', { frontendUrls: getFrontendUrls(), ...getNetworkInfo() });
    }
  });

  return {
    app,
    httpServer,
    io: realtime.io,
    services,
    hubIdentity,
    getFrontendUrls,
    getBackendUrls,
    networkMonitor,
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
      if (!['0.0.0.0', '::'].includes(config.host)) {
        networkLogger.warn(`HOST=${config.host}: the hub only accepts connections on that address. Use 0.0.0.0 so phones can reach it.`);
      }
      await networkMonitor.start(); // logs the reachable URLs and starts mDNS
      return boundPort;
    },

    async stop() {
      if (sweepTimer) clearInterval(sweepTimer);
      networkMonitor.stop();
      await mdnsRestart;
      pairingService.stop();
      reachabilityService.stop();
      await mdns?.stop();
      await realtime.close();
      if (httpServer.listening) await new Promise((resolve) => httpServer.close(() => resolve()));
      await repository.close();
    },
  };
}
