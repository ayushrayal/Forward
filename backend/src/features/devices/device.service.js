import { EventEmitter } from 'node:events';
import { AppError } from '../../shared/errors/app-error.js';
import { generateId, generateToken, hashSecret } from '../../shared/utils/crypto.js';

export const DEVICE_TYPES = ['android', 'windows'];
export const CREDENTIAL_KINDS = ['agent', 'browser'];

/**
 * Device registry business logic. Emits:
 *  - 'device:updated'  (publicDevice)
 *  - 'device:removed'  ({ id })
 *  - 'credentials:revoked' ({ deviceId, credentialIds })
 *  - 'network:changed' (deviceId)
 */
export class DeviceService extends EventEmitter {
  constructor({ repository, presence, reachabilityResults, config, logger, now = () => Date.now() }) {
    super();
    this.repository = repository;
    this.presence = presence;
    this.reachabilityResults = reachabilityResults;
    this.config = config;
    this.logger = logger;
    this.now = now;
  }

  // ---------- reads ----------

  list() {
    return this.repository.all().map((device) => this.toPublic(device));
  }

  getRaw(id) {
    return this.repository.get(id);
  }

  getPublic(id) {
    const device = this.repository.get(id);
    if (!device) throw AppError.notFound('Device not found');
    return this.toPublic(device);
  }

  isOnline(id) {
    return this.presence.isOnline(id);
  }

  /** Presence for Windows devices is driven by the PC Agent only, not a browser tab on that PC. */
  countsForPresence(device, credential) {
    return device.type === 'android' || credential.kind === 'agent';
  }

  authenticate(token) {
    if (typeof token !== 'string' || token.length < 20) return null;
    const match = this.repository.findByTokenHash(hashSecret(token));
    if (!match) return null;
    const nowIso = new Date(this.now()).toISOString();
    // Touch lastUsedAt at most every 5 minutes to keep writes cheap.
    if (!match.credential.lastUsedAt || Date.parse(nowIso) - Date.parse(match.credential.lastUsedAt) > 300_000) {
      match.credential.lastUsedAt = nowIso;
      this.repository.persistSoon();
    }
    return match;
  }

  // ---------- registration ----------

  async upsertWindowsDevice({ name, installIdHash, network, agentVersion }) {
    const nowIso = new Date(this.now()).toISOString();
    const existing = this.repository.findByInstallIdHash(installIdHash);
    if (existing) {
      // Same PC Agent installation pairing again: keep its permanent ID, never duplicate.
      await this.repository.update(existing.id, (device) => {
        device.name = name;
        device.agentVersion = agentVersion ?? device.agentVersion;
        device.pairedAt = nowIso;
        device.pairingStatus = 'paired';
        if (network) device.network = { ...network, reportedAt: nowIso };
      });
      this.logger?.info('Re-paired existing PC (device ID unchanged)', { deviceId: existing.id });
      return { device: existing, created: false };
    }

    const device = {
      id: generateId('dev'),
      name,
      type: 'windows',
      pairingStatus: 'paired',
      createdAt: nowIso,
      pairedAt: nowIso,
      lastSeenAt: null,
      installIdHash,
      agentVersion: agentVersion ?? null,
      network: network ? { ...network, reportedAt: nowIso } : null,
      credentials: [],
    };
    await this.repository.insert(device);
    this.logger?.info('Registered new PC', { deviceId: device.id });
    return { device, created: true };
  }

  async createAndroidDevice({ name }) {
    const nowIso = new Date(this.now()).toISOString();
    const device = {
      id: generateId('dev'),
      name,
      type: 'android',
      pairingStatus: 'paired',
      createdAt: nowIso,
      pairedAt: nowIso,
      lastSeenAt: null,
      installIdHash: null,
      agentVersion: null,
      network: null,
      credentials: [],
    };
    await this.repository.insert(device);
    this.logger?.info('Registered new Android device', { deviceId: device.id });
    return device;
  }

  /**
   * Issues a new bearer token for a device. The raw token is returned exactly once;
   * only its SHA-256 hash is stored. With replaceKind, older credentials of the same kind
   * are revoked (used when a PC Agent re-pairs).
   */
  async issueCredential(deviceId, kind, { replaceKind = false } = {}) {
    if (!CREDENTIAL_KINDS.includes(kind)) throw new Error(`Unknown credential kind ${kind}`);
    const token = generateToken();
    const nowIso = new Date(this.now()).toISOString();
    let revoked = [];
    const updated = await this.repository.update(deviceId, (device) => {
      if (replaceKind) {
        revoked = device.credentials.filter((c) => c.kind === kind).map((c) => c.id);
        device.credentials = device.credentials.filter((c) => c.kind !== kind);
      }
      device.credentials.push({
        id: generateId('cred'),
        kind,
        tokenHash: hashSecret(token),
        createdAt: nowIso,
        lastUsedAt: null,
      });
    });
    if (!updated) throw AppError.notFound('Device not found');
    if (revoked.length) this.emit('credentials:revoked', { deviceId, credentialIds: revoked });
    this.emit('device:updated', this.toPublic(updated));
    return token;
  }

  /** Keeps only the newest `keep` credentials of a kind (oldest are revoked and their sockets closed). */
  async pruneCredentials(deviceId, kind, keep) {
    let revoked = [];
    await this.repository.update(deviceId, (device) => {
      const ofKind = device.credentials.filter((c) => c.kind === kind).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      revoked = ofKind.slice(0, Math.max(0, ofKind.length - keep)).map((c) => c.id);
      device.credentials = device.credentials.filter((c) => !revoked.includes(c.id));
    });
    if (revoked.length) this.emit('credentials:revoked', { deviceId, credentialIds: revoked });
    return revoked.length;
  }

  async revokeCredential(deviceId, credentialId) {
    await this.repository.update(deviceId, (device) => {
      device.credentials = device.credentials.filter((c) => c.id !== credentialId);
    });
    this.emit('credentials:revoked', { deviceId, credentialIds: [credentialId] });
  }

  // ---------- updates ----------

  async rename(id, name) {
    const device = await this.repository.update(id, (d) => {
      d.name = name;
    });
    if (!device) throw AppError.notFound('Device not found');
    const view = this.toPublic(device);
    this.emit('device:updated', view);
    return view;
  }

  async remove(id) {
    const device = await this.repository.remove(id);
    if (!device) throw AppError.notFound('Device not found');
    this.presence.forget(id);
    this.reachabilityResults.delete(id);
    this.emit('credentials:revoked', { deviceId: id, credentialIds: device.credentials.map((c) => c.id) });
    this.emit('device:removed', { id });
    this.logger?.info('Device removed', { deviceId: id });
    return { id };
  }

  /** Records a heartbeat from an authenticated credential (socket or REST). */
  recordHeartbeat(device, credential, { network } = {}) {
    if (this.countsForPresence(device, credential)) {
      this.presence.heartbeat(device.id);
      this.repository.update(device.id, (d) => {
        d.lastSeenAt = new Date(this.now()).toISOString();
      }, { soon: true });
    }
    if (network && device.type === 'windows' && credential.kind === 'agent') {
      return this.updateNetwork(device.id, network);
    }
    return Promise.resolve(false);
  }

  /** Stores the agent's current LAN addresses. Returns true if they changed (IP change). */
  async updateNetwork(id, network) {
    const device = this.repository.get(id);
    if (!device) return false;
    const nowIso = new Date(this.now()).toISOString();
    const previous = device.network;
    const changed =
      !previous ||
      previous.lanPort !== network.lanPort ||
      JSON.stringify(previous.addresses.map((a) => a.address)) !== JSON.stringify(network.addresses.map((a) => a.address));

    await this.repository.update(id, (d) => {
      d.network = { addresses: network.addresses, lanPort: network.lanPort, reportedAt: nowIso };
    }, { soon: !changed });

    if (changed) {
      this.reachabilityResults.delete(id);
      this.logger?.info('PC network address changed', { deviceId: id, addresses: network.addresses.map((a) => a.address) });
      this.emit('network:changed', id);
      this.emit('device:updated', this.toPublic(this.repository.get(id)));
    }
    return changed;
  }

  /** Called by presence on online/offline transitions. */
  handlePresenceChange(id, online) {
    const device = this.repository.get(id);
    if (!device) return;
    if (!online) {
      const lastHeartbeat = this.presence.lastHeartbeatAt(id);
      if (lastHeartbeat) {
        this.repository
          .update(id, (d) => {
            d.lastSeenAt = new Date(lastHeartbeat).toISOString();
          })
          .catch((error) => this.logger?.error('Failed to persist lastSeenAt', { error }));
      }
    }
    this.logger?.info(`Device ${online ? 'online' : 'offline'}`, { deviceId: id });
    this.emit('device:updated', this.toPublic(device));
  }

  emitUpdated(id) {
    const device = this.repository.get(id);
    if (device) this.emit('device:updated', this.toPublic(device));
  }

  // ---------- presentation ----------

  toPublic(device) {
    const online = this.presence.isOnline(device.id);
    const lastHeartbeat = this.presence.lastHeartbeatAt(device.id);
    const lastSeenAt = online && lastHeartbeat ? new Date(lastHeartbeat).toISOString() : device.lastSeenAt;
    const reachability = this.#reachabilityView(device, online);
    const { connectionStatus, statusMessage } = this.#describeConnection(device, online, reachability, lastSeenAt);

    let network = null;
    if (device.network) {
      const reportedAt = Date.parse(device.network.reportedAt);
      network = {
        addresses: device.network.addresses,
        lanPort: device.network.lanPort,
        reportedAt: device.network.reportedAt,
        stale: !online && this.now() - reportedAt > this.config.reachability.addressStaleMs,
      };
    }

    return {
      id: device.id,
      name: device.name,
      type: device.type,
      pairingStatus: device.pairingStatus,
      status: online ? 'online' : 'offline',
      connectionStatus,
      statusMessage,
      lastSeenAt,
      createdAt: device.createdAt,
      pairedAt: device.pairedAt,
      agentVersion: device.agentVersion,
      network,
      reachability,
    };
  }

  #reachabilityView(device, online) {
    if (device.type !== 'windows') return { state: 'not-applicable' };
    if (!online) return { state: 'unknown', reason: 'PC Agent is not connected' };
    const result = this.reachabilityResults.get(device.id);
    if (!result) return { state: 'unknown', reason: 'Direct LAN route not checked yet' };
    return result;
  }

  #describeConnection(device, online, reachability, lastSeenAt) {
    if (!online) {
      if (!lastSeenAt) {
        return {
          connectionStatus: 'never-connected',
          statusMessage:
            device.type === 'windows'
              ? 'Registered, but the PC Agent has not connected yet.'
              : 'Registered, but this phone has not connected yet.',
        };
      }
      return {
        connectionStatus: 'offline',
        statusMessage:
          device.type === 'windows'
            ? 'Registered but not reachable right now: the PC Agent is not connected to the hub.'
            : 'Registered but not connected: Forward is not open on this phone.',
      };
    }
    if (device.type === 'windows' && reachability.state === 'unreachable') {
      return {
        connectionStatus: 'connected-no-direct-route',
        statusMessage:
          'PC Agent is connected to the hub, but its LAN address did not answer a direct check. Check Windows Firewall or hotspot client isolation.',
      };
    }
    if (device.type === 'windows' && reachability.state === 'reachable') {
      return { connectionStatus: 'connected', statusMessage: `Connected. Direct LAN route verified (${reachability.latencyMs} ms).` };
    }
    return { connectionStatus: 'connected', statusMessage: 'Connected to the hub.' };
  }
}
