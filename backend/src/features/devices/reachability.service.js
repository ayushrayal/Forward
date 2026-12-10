import { randomBytes } from 'node:crypto';
import { AppError } from '../../shared/errors/app-error.js';
import { hmacHex, safeEqualHex } from '../../shared/utils/crypto.js';

const MAX_ADDRESSES_TO_PROBE = 4;
const DIRECT_CHALLENGE_TTL_MS = 60_000;

/** The agent proves it holds the device token without revealing it: HMAC(sha256(token), "ping:" + challenge). */
export function expectedPingProof(tokenHash, challenge) {
  return hmacHex(tokenHash, `ping:${challenge}`);
}

/**
 * Checks whether a PC Agent's reported LAN address actually answers, and that the thing
 * answering is that specific agent (so a stale IP now owned by another machine can't be
 * mistaken for it). Results live in memory only; they are recomputed after restarts.
 */
export class ReachabilityService {
  constructor({ deviceService, results, config, logger, fetchImpl = globalThis.fetch, now = () => Date.now() }) {
    this.deviceService = deviceService;
    this.results = results;
    this.config = config;
    this.logger = logger;
    this.fetch = fetchImpl;
    this.now = now;
    this.inFlight = new Map();
    this.directChallenges = new Map();
    this.timer = null;
    this.onNetworkChanged = (id) => {
      this.probe(id).catch(() => {});
    };
  }

  start() {
    this.deviceService.on('network:changed', this.onNetworkChanged);
    this.timer = setInterval(() => this.probeAllOnline(), this.config.reachability.probeIntervalMs);
    this.timer.unref?.();
  }

  stop() {
    this.deviceService.off('network:changed', this.onNetworkChanged);
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  probeAllOnline() {
    for (const device of this.deviceService.repository.all()) {
      if (device.type === 'windows' && this.deviceService.isOnline(device.id)) {
        this.probe(device.id).catch((error) => this.logger?.warn('Reachability probe failed', { error }));
      }
    }
  }

  probe(deviceId) {
    if (this.inFlight.has(deviceId)) return this.inFlight.get(deviceId);
    const run = this.#probe(deviceId).finally(() => this.inFlight.delete(deviceId));
    this.inFlight.set(deviceId, run);
    return run;
  }

  async #probe(deviceId) {
    const device = this.deviceService.getRaw(deviceId);
    if (!device) throw AppError.notFound('Device not found');
    if (device.type !== 'windows') return { state: 'not-applicable' };

    const agentCredential = device.credentials.find((c) => c.kind === 'agent');
    const addresses = (device.network?.addresses ?? []).slice(0, MAX_ADDRESSES_TO_PROBE);
    const checkedAt = new Date(this.now()).toISOString();

    let result;
    if (!agentCredential || !device.network?.lanPort || addresses.length === 0) {
      result = { state: 'unknown', reason: 'The PC Agent has not reported a LAN address yet', checkedAt };
    } else {
      result = await this.#probeAddresses(addresses, device.network.lanPort, agentCredential.tokenHash, checkedAt);
    }

    const previous = this.results.get(deviceId);
    this.results.set(deviceId, result);
    if (previous?.state !== result.state || previous?.address !== result.address) {
      this.deviceService.emitUpdated(deviceId);
    }
    return result;
  }

  async #probeAddresses(addresses, port, tokenHash, checkedAt) {
    let sawImpostor = false;
    const errors = [];
    for (const { address } of addresses) {
      const challenge = randomBytes(16).toString('hex');
      const started = performance.now();
      try {
        const response = await this.fetch(`http://${address}:${port}/forward/ping?challenge=${challenge}`, {
          signal: AbortSignal.timeout(this.config.reachability.probeTimeoutMs),
          headers: { accept: 'application/json' },
        });
        const body = await response.json().catch(() => null);
        const latencyMs = Math.round(performance.now() - started);
        if (body?.service === 'forward-agent' && safeEqualHex(String(body.proof ?? ''), expectedPingProof(tokenHash, challenge))) {
          return { state: 'reachable', address, port, latencyMs, checkedAt };
        }
        sawImpostor = true;
        errors.push(`${address}: answered but is not this PC Agent`);
      } catch (error) {
        errors.push(`${address}: ${error.name === 'TimeoutError' ? 'timed out' : 'no response'}`);
      }
    }
    return {
      state: 'unreachable',
      reason: sawImpostor
        ? 'A different device answered at the last known address (the IP may have changed).'
        : 'No reported LAN address answered within the timeout.',
      attempts: errors,
      checkedAt,
    };
  }

  // ----- browser → PC direct-route check (e.g. phone on hotspot → this PC) -----

  createDirectRouteChallenge(pcDeviceId, requesterId) {
    const device = this.deviceService.getRaw(pcDeviceId);
    if (!device) throw AppError.notFound('Device not found');
    if (device.type !== 'windows') throw AppError.badRequest('Direct-route checks only apply to PCs');
    if (!device.network?.addresses?.length || !device.network.lanPort) {
      throw AppError.conflict('This PC has not reported a LAN address yet. Start its PC Agent.', 'NO_LAN_ADDRESS');
    }
    this.#pruneChallenges();
    const challenge = randomBytes(16).toString('hex');
    const expiresAt = this.now() + DIRECT_CHALLENGE_TTL_MS;
    this.directChallenges.set(challenge, { pcDeviceId, requesterId, expiresAt });
    return {
      challenge,
      expiresAt: new Date(expiresAt).toISOString(),
      timeoutMs: this.config.reachability.probeTimeoutMs,
      candidates: device.network.addresses
        .slice(0, MAX_ADDRESSES_TO_PROBE)
        .map(({ address }) => `http://${address}:${device.network.lanPort}`),
    };
  }

  verifyDirectRoute(pcDeviceId, requesterId, { challenge, proof, url, latencyMs }) {
    const entry = this.directChallenges.get(challenge);
    this.directChallenges.delete(challenge);
    if (!entry || entry.pcDeviceId !== pcDeviceId || entry.requesterId !== requesterId || entry.expiresAt < this.now()) {
      throw AppError.badRequest('Challenge is invalid or expired', null, 'INVALID_CHALLENGE');
    }
    const device = this.deviceService.getRaw(pcDeviceId);
    const agentCredential = device?.credentials.find((c) => c.kind === 'agent');
    const verified = Boolean(agentCredential && safeEqualHex(proof, expectedPingProof(agentCredential.tokenHash, challenge)));
    return { verified, url, latencyMs, checkedAt: new Date(this.now()).toISOString() };
  }

  #pruneChallenges() {
    const current = this.now();
    for (const [key, value] of this.directChallenges) if (value.expiresAt < current) this.directChallenges.delete(key);
  }
}
