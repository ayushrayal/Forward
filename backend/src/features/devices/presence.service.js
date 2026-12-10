/**
 * Tracks live presence per device.
 *
 * A device is online when it has sent a heartbeat (or connected) within the heartbeat
 * timeout AND has not disconnected since. Ordering uses a monotonic sequence number
 * rather than timestamps so a disconnect and a heartbeat in the same millisecond can't
 * be confused.
 */
export class PresenceService {
  constructor({ timeoutMs, now = () => Date.now(), onChange = () => {} }) {
    this.timeoutMs = timeoutMs;
    this.now = now;
    this.onChange = onChange;
    this.entries = new Map();
    this.lastKnown = new Map();
    this.sequence = 0;
  }

  #entry(deviceId) {
    let entry = this.entries.get(deviceId);
    if (!entry) {
      entry = { sockets: new Set(), lastHeartbeatAt: 0, heartbeatSeq: 0, disconnectSeq: 0 };
      this.entries.set(deviceId, entry);
    }
    return entry;
  }

  attach(deviceId, socketId) {
    const entry = this.#entry(deviceId);
    entry.sockets.add(socketId);
    this.heartbeat(deviceId);
  }

  detach(deviceId, socketId) {
    const entry = this.entries.get(deviceId);
    if (!entry) return;
    entry.sockets.delete(socketId);
    if (entry.sockets.size === 0) {
      this.sequence += 1;
      entry.disconnectSeq = this.sequence;
    }
    this.evaluate(deviceId);
  }

  heartbeat(deviceId) {
    const entry = this.#entry(deviceId);
    this.sequence += 1;
    entry.heartbeatSeq = this.sequence;
    entry.lastHeartbeatAt = this.now();
    this.evaluate(deviceId);
  }

  isOnline(deviceId) {
    const entry = this.entries.get(deviceId);
    if (!entry || entry.heartbeatSeq === 0) return false;
    if (entry.disconnectSeq > entry.heartbeatSeq) return false;
    return this.now() - entry.lastHeartbeatAt <= this.timeoutMs;
  }

  lastHeartbeatAt(deviceId) {
    return this.entries.get(deviceId)?.lastHeartbeatAt || null;
  }

  socketCount(deviceId) {
    return this.entries.get(deviceId)?.sockets.size ?? 0;
  }

  /** Re-checks one device and fires onChange on an online/offline transition. */
  evaluate(deviceId) {
    const online = this.isOnline(deviceId);
    const previous = this.lastKnown.get(deviceId) ?? false;
    this.lastKnown.set(deviceId, online);
    if (online !== previous) this.onChange(deviceId, online);
  }

  /** Called on an interval to time out devices whose heartbeats stopped. */
  sweep() {
    for (const deviceId of this.entries.keys()) this.evaluate(deviceId);
  }

  forget(deviceId) {
    this.entries.delete(deviceId);
    this.lastKnown.delete(deviceId);
  }
}
