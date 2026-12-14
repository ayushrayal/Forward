import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { discoverHub, rankFrontendUrls } from './discovery/hub-discovery.js';
import { HubClient, HubError } from './hub/hub-client.js';
import { connectToHub } from './hub/hub-connection.js';
import { AgentStateStore } from './identity/agent-state.js';
import { createCredentialStore } from './identity/credential-store.js';
import { createLanServer } from './local-server/lan-server.js';
import { ConfirmationBroker } from './pairing/confirmation-broker.js';
import { printPairingBanner, printStatus } from './terminal/terminal-ui.js';
import { isLoopbackHost, readNetworkSnapshot } from './utils/network.js';
import { publicProfileWarnings, readWindowsNetworkProfiles } from './utils/windows-network-profile.js';

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });

function hubProofFor(token, challenge) {
  const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');
  return createHmac('sha256', Buffer.from(tokenHash, 'hex')).update(`hub:${challenge}`, 'utf8').digest('hex');
}

/**
 * The PC Agent's main loop:
 *   discover hub → (pair if needed) → verify hub → stay connected with heartbeats
 * and back to discovery whenever the hub disappears, its IP changes, or this PC is unpaired.
 */
export class ForwardAgent extends EventEmitter {
  constructor({ config, logger, terminal = true }) {
    super();
    this.config = config;
    this.logger = logger;
    this.terminal = terminal;
    this.stateStore = new AgentStateStore({ dataDir: config.dataDir, logger });
    this.credentials = createCredentialStore({ dataDir: config.dataDir, logger });
    this.broker = new ConfirmationBroker({ interactive: config.interactive });
    this.token = null;
    this.hub = null;
    this.connection = null;
    this.abort = new AbortController();
    this.uiUrl = '';
    this.view = { phase: 'starting', message: 'Starting…', connection: null, pairing: null };
    this.network = { primaryAddress: null, candidates: [], usable: [], key: '' };
    this.readSnapshot = config.readNetworkSnapshot ?? readNetworkSnapshot;
    this.readProfiles = config.readNetworkProfiles ?? readWindowsNetworkProfiles;
    this.networkTimer = null;
    this.onNetworkChange = null;
    this.lanServer = createLanServer({
      host: config.lanHost,
      port: config.lanPort,
      getToken: () => this.token,
      version: config.version,
      logger,
    });
  }

  async start() {
    const state = await this.stateStore.load();
    if (state.credential) {
      try {
        this.token = await this.credentials.unprotect(state.credential);
      } catch (error) {
        this.logger.warn('Stored credential could not be decrypted; this PC will pair again', { error });
        await this.stateStore.clearPairing();
      }
    }
    this.lanPort = await this.lanServer.start();
    if (this.lanPort) this.logger.info(`LAN reachability endpoint on ${this.config.lanHost}:${this.lanPort}`);
    await this.#checkNetwork({ initial: true });
    this.networkTimer = setInterval(() => {
      this.#checkNetwork().catch((error) => this.logger.warn('Network check failed', { error: error.message }));
    }, this.config.networkCheckIntervalMs);
    this.networkTimer.unref?.();
    this.loop = this.#runLoop().catch((error) => {
      this.logger.error('Agent loop crashed', { error: error.message });
      this.#set({ phase: 'error', message: error.message });
    });
  }

  async stop() {
    this.abort.abort();
    clearInterval(this.networkTimer);
    this.broker.cancel();
    this.connection?.close();
    if (this.view.pairing?.sessionId && this.hub) {
      await new HubClient(this.hub.url, { timeoutMs: 1500 })
        .delete(`/api/pairing/sessions/${this.view.pairing.sessionId}`, { headers: { 'x-pairing-secret': this.pairingSecret } })
        .catch(() => {});
    }
    await this.lanServer.stop();
  }

  async reset() {
    await this.stateStore.load();
    await this.stateStore.clearPairing();
    await this.credentials.clear();
  }

  snapshot() {
    const state = this.stateStore.get();
    return {
      version: this.config.version,
      deviceName: this.config.deviceName,
      deviceId: state?.device?.id ?? null,
      paired: Boolean(this.token),
      hub: this.hub ? { url: this.hub.url, name: this.hub.info.hubName, source: this.hub.source } : null,
      lanPort: this.lanPort ?? null,
      addresses: this.getNetwork().addresses,
      phoneUrl: this.hub ? (this.#phoneUrl() ?? null) : null,
      pendingConfirmation: this.broker.current,
      ...this.view,
    };
  }

  /** This PC's current LAN addresses (default-route interface first), as reported to the hub. */
  getNetwork() {
    const { usable, candidates } = this.network;
    const chosen = (usable.length ? usable : candidates).slice(0, 8);
    return {
      lanPort: this.lanPort || this.config.lanPort,
      addresses: chosen.map(({ address, interface: name }) => ({ address, interface: name })),
    };
  }

  answerConfirmation(approved) {
    return this.broker.answer(approved);
  }

  /**
   * Asks the hub for a one-time sign-in link so this PC's browser can open the dashboard as this PC.
   * `returnOrigin` is the dashboard origin the browser came from (localhost or a LAN IP). Browsers keep
   * sign-ins per origin, so the ticket must go back to that exact origin — but only if it really is a
   * Forward dashboard address (loopback or one of the hub's current dashboard URLs, on the dashboard
   * port). Anything else is refused so a ticket can never be sent to another website.
   */
  async createDashboardLink(returnOrigin = null) {
    if (!this.token || !this.hub) throw new Error('This PC is not paired and connected to a hub yet. Pair it from your phone first.');
    const client = new HubClient(this.hub.url);
    try {
      const info = await client.get('/api/discovery');
      this.hub.info = { ...this.hub.info, ...info };
    } catch {
      // keep the last known addresses
    }
    const base = returnOrigin ? this.#checkReturnOrigin(returnOrigin) : this.#dashboardBase();
    const { ticket } = await client.post('/api/auth/browser-tickets', {}, { token: this.token });
    return `${base}/link?ticket=${encodeURIComponent(ticket)}`;
  }

  #checkReturnOrigin(raw) {
    let url;
    try {
      url = new URL(raw);
    } catch {
      throw new Error('Invalid dashboard address');
    }
    const frontendUrls = (this.hub.info.frontendUrls ?? []).map((u) => new URL(u));
    const ports = new Set(frontendUrls.map((u) => u.port));
    if (ports.size === 0) ports.add('5173');
    const knownHosts = new Set(frontendUrls.map((u) => u.hostname));
    const hostOk = isLoopbackHost(url.hostname) || knownHosts.has(url.hostname);
    if (!['http:', 'https:'].includes(url.protocol) || !hostOk || !ports.has(url.port) || url.username || url.password) {
      throw new Error(`Refusing to send a sign-in link to ${url.origin}: it is not this hub's dashboard address`);
    }
    return url.origin;
  }

  restartPairing() {
    this.restartPairingRequested = true;
    this.broker.cancel();
  }

  // ---------------------------------------------------------------------------

  /**
   * Re-reads this PC's interfaces. On a change (Wi-Fi ↔ hotspot, new DHCP lease) it logs the new
   * address and lets the current phase react: a connection over a LAN URL is re-evaluated at once,
   * pairing refreshes its QR code. The device ID and credential are kept.
   */
  async #checkNetwork({ initial = false } = {}) {
    const next = await this.readSnapshot();
    const previous = this.network;
    this.network = next;
    if (!initial && next.key === previous.key) return;

    const primary = next.usable[0];
    const label = primary ? `${primary.interface} ${primary.address}${primary.primary ? ' (default route)' : ''}` : 'no usable LAN address';
    if (initial) {
      this.logger.info(`This PC's network: ${label}`);
    } else {
      const before = previous.usable.map((c) => c.address).join(', ') || 'none';
      this.logger.warn(`Network changed: ${before} → ${next.usable.map((c) => c.address).join(', ') || 'none'} (now ${label}). Device ID is unchanged.`);
    }
    for (const warning of publicProfileWarnings(await this.readProfiles(), next.usable)) this.logger.warn(warning);
    if (!initial) this.onNetworkChange?.(next);
    this.emit('change', this.snapshot());
  }

  #set(patch) {
    this.view = { ...this.view, ...patch };
    this.emit('change', this.snapshot());
  }

  async #runLoop() {
    const { signal } = this.abort;
    while (!signal.aborted) {
      this.#set({ phase: 'discovering', message: 'Looking for the Forward hub…', pairing: null });
      const state = this.stateStore.get();
      const found = await discoverHub({
        configuredUrl: this.config.hubUrl,
        storedUrl: state.hub?.url ?? null,
        pinnedHubId: this.token ? state.hub?.hubId : null,
        localPort: this.config.localHubPort,
        usableCandidates: this.network.usable,
        timeoutMs: this.config.discoveryTimeoutMs,
        enableScan: this.config.subnetScan,
        scanTimeoutMs: this.config.subnetScanTimeoutMs,
        logger: this.logger,
        ...(this.config.discoveryOverrides ?? {}),
      });
      if (signal.aborted) return;

      // Never keep trusting an outdated IP: a stored URL that no longer answers is dropped
      // (the pinned hub ID is kept so only the same hub is accepted at its new address).
      if (found.staleStored) {
        this.logger.warn(`Stored hub URL ${found.staleStored.url} is stale: ${found.staleStored.reason}. Forgetting it.`);
        await this.stateStore.update({ hub: state.hub ? { ...state.hub, url: null } : null });
      }

      if (!found.url) {
        const message =
          'No Forward hub found. Start the backend ("npm run dev") on the hub PC, or set FORWARD_HUB_URL in pc-agent/.env to http://<hub PC IP>:4000.';
        this.#set({ phase: 'hub-unreachable', message, hub: null, attempts: found.attempts });
        this.logger.warn(message);
        const primary = this.network.usable[0];
        this.logger.warn(`  This PC: ${primary ? `${primary.interface} ${primary.address}` : 'no usable LAN address (not connected?)'}`);
        for (const attempt of found.attempts) this.logger.warn(`  ✗ ${attempt.method}: ${attempt.url} — ${attempt.reason}`);
        // Retry sooner if the network changes in the meantime.
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 10_000);
          this.onNetworkChange = () => {
            clearTimeout(timer);
            resolve();
          };
          signal.addEventListener('abort', () => {
            clearTimeout(timer);
            resolve();
          }, { once: true });
        });
        this.onNetworkChange = null;
        continue;
      }
      this.hub = found;
      this.#set({ attempts: [] });
      this.logger.info(`Found hub "${found.info.hubName}" at ${found.url} (method: ${found.source})`);

      if (!this.token) {
        const outcome = await this.#pair();
        if (outcome !== 'paired') continue;
      }

      const verdict = await this.#verifyHub();
      if (verdict === 'unknown-device') {
        this.logger.warn('The hub does not know this PC any more; starting pairing again');
        await this.#forgetCredentials();
        continue;
      }
      if (verdict !== 'ok') {
        this.#set({ phase: 'error', message: `Hub at ${found.url} failed identity verification; not sending credentials.` });
        await sleep(10_000, signal);
        continue;
      }

      await this.stateStore.update({ hub: { url: found.url, hubId: found.info.hubId, name: found.info.hubName } });
      await this.#holdConnection();
    }
  }

  async #verifyHub() {
    const challenge = randomBytes(16).toString('hex');
    const deviceId = this.stateStore.get().device?.id;
    if (!deviceId) return 'unknown-device';
    try {
      const { proof } = await new HubClient(this.hub.url).post('/api/discovery/verify', { deviceId, challenge });
      const expected = Buffer.from(hubProofFor(this.token, challenge), 'hex');
      const received = Buffer.from(String(proof), 'hex');
      return expected.length === received.length && timingSafeEqual(expected, received) ? 'ok' : 'mismatch';
    } catch (error) {
      if (error instanceof HubError && error.status === 404) return 'unknown-device';
      return 'unreachable';
    }
  }

  async #forgetCredentials() {
    this.token = null;
    await this.stateStore.clearPairing();
  }

  /** Stays connected until revoked or until the hub has been unreachable long enough to rediscover. */
  #holdConnection() {
    const { signal } = this.abort;
    return new Promise((resolve) => {
      let finished = false;
      const finish = async (reason) => {
        if (finished) return;
        finished = true;
        this.onNetworkChange = null;
        clearInterval(watchdog);
        this.connection?.close();
        this.connection = null;
        if (reason === 'revoked') await this.#forgetCredentials();
        resolve(reason);
      };

      this.#set({ phase: 'connecting', message: `Connecting to ${this.hub.url}…`, connection: { status: 'connecting' } });
      this.connection = connectToHub({
        url: this.hub.url,
        token: this.token,
        getNetwork: () => this.getNetwork(),
        networkCheckIntervalMs: this.config.networkCheckIntervalMs,
        logger: this.logger,
        onStatus: (status) => {
          if (status.status === 'connected') {
            this.logger.info(`Connected to hub — this PC is online as "${this.config.deviceName}"`);
            if (this.terminal) printStatus(`Connected. Phones paired with this hub now see "${this.config.deviceName}" as online.`);
            this.#set({ phase: 'connected', message: 'Connected to the hub', connection: { status: 'connected', since: new Date().toISOString() } });
          } else {
            this.#set({ phase: 'reconnecting', message: `Lost the hub (${status.reason}); retrying…`, connection: { status: status.status } });
          }
        },
        onRevoked: (reason) => {
          this.logger.warn(reason);
          if (this.terminal) printStatus(`${reason} Pairing again.`);
          finish('revoked');
        },
        onHubNetwork: (info) => {
          // The hub PC's address changed; keep dashboard links current.
          this.hub.info = { ...this.hub.info, frontendUrls: info.frontendUrls };
          this.logger.info(`Hub reports new dashboard URL(s): ${info.frontendUrls.join(', ') || 'none'}`);
        },
      });

      // This PC's network changed. A loopback connection survives it (the hub is on this PC) and only
      // needs the new addresses reported; a connection over a LAN IP is re-evaluated immediately.
      this.onNetworkChange = () => {
        if (isLoopbackHost(new URL(this.hub.url).hostname)) {
          this.connection?.reportNetwork();
        } else {
          this.logger.warn(`Re-checking the hub connection (${this.hub.url}) after the network change`);
          finish('rediscover');
        }
      };

      // If the hub has been gone for a while, its IP may have changed: rediscover it.
      const watchdog = setInterval(() => {
        const since = this.connection?.disconnectedSince;
        if (since && Date.now() - since > this.config.rediscoverAfterMs) {
          this.logger.warn('Hub unreachable for a while; searching for it again (its IP may have changed)');
          finish('rediscover');
        }
      }, 2000);
      signal.addEventListener('abort', () => finish('stopped'), { once: true });
    });
  }

  /** Phone-facing pairing URLs from the hub's *current* addresses. Never localhost; empty if offline. */
  #pairingUrls(frontendUrls, code) {
    const hubHost = new URL(this.hub.url).hostname;
    let urls = rankFrontendUrls(frontendUrls ?? [], this.hub.url).filter((u) => !isLoopbackHost(new URL(u).hostname));
    if (!isLoopbackHost(hubHost) && !urls.some((u) => new URL(u).hostname === hubHost)) {
      const port = urls[0] ? new URL(urls[0]).port : '5173';
      urls = [`http://${hubHost}:${port}`, ...urls];
    }
    return urls.map((base) => `${base}/pair?code=${code}`);
  }

  /** Where a phone on this network should open the dashboard (never localhost). */
  #phoneUrl() {
    const urls = rankFrontendUrls(this.hub.info.frontendUrls ?? [], this.hub.url).filter((u) => !isLoopbackHost(new URL(u).hostname));
    return urls[0];
  }

  #dashboardBase() {
    const urls = this.hub.info.frontendUrls ?? [];
    const port = urls[0] ? new URL(urls[0]).port : '5173';
    if (isLoopbackHost(new URL(this.hub.url).hostname)) return `http://localhost:${port}`;
    return rankFrontendUrls(urls, this.hub.url)[0] ?? `http://${new URL(this.hub.url).hostname}:${port}`;
  }

  /** Runs pairing sessions until one is confirmed, or the hub is lost. */
  async #pair() {
    const { signal } = this.abort;
    const client = new HubClient(this.hub.url);
    const state = this.stateStore.get();

    while (!signal.aborted) {
      let session;
      try {
        session = await client.post('/api/pairing/sessions', {
          deviceName: this.config.deviceName,
          installId: state.installId,
          agentVersion: this.config.version,
          network: this.getNetwork(),
        });
      } catch (error) {
        this.logger.warn('Could not start a pairing session', { error: error.message });
        return 'hub-lost';
      }

      this.pairingSecret = session.sessionSecret;
      this.restartPairingRequested = false;
      const pairingUrls = this.#pairingUrls(session.frontendUrls, session.code);
      this.#set({
        phase: 'pairing',
        message: 'Waiting for a phone to enter the pairing code',
        pairing: {
          sessionId: session.sessionId,
          displayCode: session.displayCode,
          pairingUrl: pairingUrls[0] ?? null,
          otherUrls: pairingUrls.slice(1),
          expiresAt: session.expiresAt,
          status: 'pending',
          claim: null,
        },
      });
      await this.#printBanner(session, pairingUrls);

      const outcome = await this.#pollSession(client, session);
      if (outcome === 'paired' || outcome === 'hub-lost') return outcome;
      // otherwise: expired / rejected / cancelled / restart → loop for a fresh code
    }
    return 'stopped';
  }

  async #printBanner(session, pairingUrls) {
    if (pairingUrls[0]) this.logger.info(`Pairing QR code points to ${pairingUrls[0].replace(/\?code=.*$/, '')}`);
    else this.logger.warn('No LAN address: the pairing QR code cannot be shown until this PC joins Wi-Fi or the hotspot.');
    if (!this.terminal) return;
    await printPairingBanner({
      displayCode: session.displayCode,
      pairingUrl: pairingUrls[0] ?? '(no LAN address found — connect this PC to Wi-Fi or the hotspot)',
      otherUrls: pairingUrls.slice(1).map((u) => u.replace(/\/pair\?.*$/, '')),
      expiresAt: session.expiresAt,
      uiUrl: this.uiUrl || 'the agent page',
    });
  }

  async #pollSession(client, session) {
    const { signal } = this.abort;
    const headers = { 'x-pairing-secret': session.sessionSecret };
    let failures = 0;
    let decision;
    let asked = false;

    while (!signal.aborted) {
      await sleep(this.config.pairingPollIntervalMs, signal);
      if (this.restartPairingRequested) {
        await client.delete(`/api/pairing/sessions/${session.sessionId}`, { headers }).catch(() => {});
        return 'restart';
      }

      let status;
      try {
        status = await client.get(`/api/pairing/sessions/${session.sessionId}`, { headers });
        failures = 0;
      } catch (error) {
        if (error instanceof HubError && error.status === 404) return 'restart';
        failures += 1;
        if (failures >= 5) return 'hub-lost';
        continue;
      }

      this.#set({ pairing: { ...this.view.pairing, status: status.status, claim: status.claim } });

      // The hub's address changed while this code is on screen: refresh the QR code (same code).
      if (status.status === 'pending' && Array.isArray(status.frontendUrls)) {
        const urls = this.#pairingUrls(status.frontendUrls, session.code);
        if ((urls[0] ?? null) !== this.view.pairing.pairingUrl) {
          this.logger.warn('Network changed during pairing; updated the QR code to the new address');
          this.#set({ pairing: { ...this.view.pairing, pairingUrl: urls[0] ?? null, otherUrls: urls.slice(1) } });
          await this.#printBanner(session, urls);
        }
      }

      if (status.status === 'awaiting_confirmation') {
        if (!asked) {
          asked = true;
          this.#set({ phase: 'awaiting-confirmation', message: `"${status.claim.deviceName}" wants to pair — confirm on this PC` });
          this.broker
            .ask({ deviceName: status.claim.deviceName, verificationCode: status.claim.verificationCode })
            .then((approved) => {
              decision = approved;
            });
        }
        if (decision === undefined) continue;
        try {
          const result = await client.post(`/api/pairing/sessions/${session.sessionId}/confirm`, { approve: decision }, { headers });
          if (result.status === 'confirmed') {
            await this.#savePairing(result);
            return 'paired';
          }
          if (this.terminal) printStatus('Pairing rejected. Generating a new code…');
          return 'rejected';
        } catch (error) {
          this.logger.warn('Pairing confirmation failed', { error: error.message });
          return 'restart';
        }
      }

      if (['expired', 'cancelled', 'rejected'].includes(status.status)) {
        this.broker.cancel();
        if (this.terminal) printStatus(`Pairing code ${status.status}. Generating a new one…`);
        return status.status;
      }
    }
    return 'stopped';
  }

  async #savePairing(result) {
    this.token = result.deviceToken;
    const credential = await this.credentials.protect(result.deviceToken);
    await this.stateStore.update({
      device: { id: result.deviceId, name: this.config.deviceName },
      credential,
      hub: { url: this.hub.url, hubId: result.hubId, name: this.hub.info.hubName },
    });
    this.pairingSecret = null;
    this.logger.info(`Paired with "${result.pairedWith.name}". Device ID ${result.deviceId}`);
    if (this.terminal) printStatus(`Paired with "${result.pairedWith.name}". This PC's device ID: ${result.deviceId}`);
    this.#set({ pairing: null });
  }
}
