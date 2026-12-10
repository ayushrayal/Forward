import path from 'node:path';
import { JsonStore } from '../../shared/storage/json-store.js';

const SCHEMA_VERSION = 1;

function isValidRegistry(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    value.version === SCHEMA_VERSION &&
    Array.isArray(value.devices) &&
    value.devices.every((d) => d && typeof d.id === 'string' && Array.isArray(d.credentials))
  );
}

/**
 * In-memory device registry backed by a crash-safe JSON file (data/devices.json).
 * Structural changes are persisted immediately; frequent, low-value updates such as
 * lastSeenAt are coalesced with persistSoon() so heartbeats don't hammer the disk.
 */
export class DeviceRepository {
  constructor({ dataDir, logger, persistDelayMs = 30_000 }) {
    this.logger = logger;
    this.persistDelayMs = persistDelayMs;
    this.store = new JsonStore({
      filePath: path.join(dataDir, 'devices.json'),
      defaultValue: { version: SCHEMA_VERSION, devices: [] },
      validate: isValidRegistry,
      logger,
    });
    this.devices = new Map();
    this.tokenIndex = new Map();
    this.persistTimer = null;
  }

  async init() {
    const data = await this.store.load();
    this.devices = new Map(data.devices.map((device) => [device.id, device]));
    this.#rebuildTokenIndex();
    this.logger?.info(`Device registry loaded (${this.devices.size} device${this.devices.size === 1 ? '' : 's'})`);
  }

  all() {
    return [...this.devices.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  get(id) {
    return this.devices.get(id) ?? null;
  }

  findByInstallIdHash(installIdHash) {
    return this.all().find((device) => device.installIdHash === installIdHash) ?? null;
  }

  findByTokenHash(tokenHash) {
    const ref = this.tokenIndex.get(tokenHash);
    if (!ref) return null;
    const device = this.devices.get(ref.deviceId);
    const credential = device?.credentials.find((c) => c.id === ref.credentialId);
    return device && credential ? { device, credential } : null;
  }

  async insert(device) {
    this.devices.set(device.id, device);
    this.#rebuildTokenIndex();
    await this.persist();
    return device;
  }

  /** Applies `mutator(device)` and persists. Pass { soon: true } for coalesced writes. */
  async update(id, mutator, { soon = false } = {}) {
    const device = this.devices.get(id);
    if (!device) return null;
    mutator(device);
    this.#rebuildTokenIndex();
    if (soon) this.persistSoon();
    else await this.persist();
    return device;
  }

  async remove(id) {
    const device = this.devices.get(id);
    if (!device) return null;
    this.devices.delete(id);
    this.#rebuildTokenIndex();
    await this.persist();
    return device;
  }

  async persist() {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    await this.store.save({ version: SCHEMA_VERSION, devices: this.all() });
  }

  persistSoon() {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persist().catch((error) => this.logger?.error('Failed to persist device registry', { error }));
    }, this.persistDelayMs);
    this.persistTimer.unref?.();
  }

  async close() {
    if (this.persistTimer) await this.persist();
    await this.store.flush();
  }

  #rebuildTokenIndex() {
    this.tokenIndex.clear();
    for (const device of this.devices.values()) {
      for (const credential of device.credentials) {
        this.tokenIndex.set(credential.tokenHash, { deviceId: device.id, credentialId: credential.id });
      }
    }
  }
}
