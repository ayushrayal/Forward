import { EventEmitter } from 'node:events';
import { readNetworkSnapshot } from '../../shared/utils/network.js';
import { publicProfileWarnings, readWindowsNetworkProfiles } from '../../shared/utils/windows-network-profile.js';

/**
 * Watches this PC's network interfaces so the hub always advertises its *current* address.
 * When Windows switches networks (home Wi-Fi → phone hotspot) or DHCP hands out a new IP,
 * it emits 'change' with the new snapshot; the hub then restarts mDNS, refreshes pairing URLs
 * and tells connected clients. Device IDs are untouched — they never depend on IPs.
 */
export class NetworkMonitor extends EventEmitter {
  constructor({ intervalMs, logger, readSnapshot = readNetworkSnapshot, readProfiles = readWindowsNetworkProfiles }) {
    super();
    this.intervalMs = intervalMs;
    this.logger = logger;
    this.readSnapshot = readSnapshot;
    this.readProfiles = readProfiles;
    this.snapshot = { primaryAddress: null, candidates: [], usable: [], key: '', takenAt: 0 };
    this.timer = null;
    this.checking = null;
  }

  async start() {
    await this.check({ initial: true });
    this.timer = setInterval(() => {
      this.check().catch((error) => this.logger?.warn('Network check failed', { error }));
    }, this.intervalMs);
    this.timer.unref?.();
    return this.snapshot;
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  get usableAddresses() {
    return this.snapshot.usable.map((c) => c.address);
  }

  /** Re-reads interfaces; emits 'change' when the usable addresses differ from last time. */
  check({ initial = false } = {}) {
    if (this.checking) return this.checking;
    this.checking = (async () => {
      const next = await this.readSnapshot();
      const previous = this.snapshot;
      this.snapshot = next;
      if (initial || next.key !== previous.key) {
        const profiles = await this.readProfiles();
        const warnings = publicProfileWarnings(profiles, next.usable);
        this.emit('change', { snapshot: next, previous: initial ? null : previous, profiles, warnings, initial });
      }
      return next;
    })().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }
}
