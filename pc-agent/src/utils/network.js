// Kept in sync with backend/src/shared/utils/network.js (no shared package in Phase 1).
import dgram from 'node:dgram';
import os from 'node:os';

// Adapters that are almost never the route a phone will use: hypervisors, containers, VPNs,
// and Windows' "Local Area Connection* N" adapters (Wi-Fi Direct / Windows Mobile Hotspot).
const VIRTUAL_ADAPTER =
  /vethernet|virtualbox|vmware|vmnet|hyper-v|wsl|docker|br-|veth|loopback|bluetooth|tailscale|zerotier|utun|tun\d|tap\d|vpn|npcap|local area connection\*|wi-fi direct/i;
const PREFERRED_ADAPTER = /wi-?fi|wireless|wlan|wlp|en\d|eth|ethernet|local area connection(?!\*)|rndis|usb/i;

export function isPrivateIPv4(address) {
  const parts = String(address).split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return false;
  const [a, b] = parts;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export function isLoopbackHost(hostname) {
  return hostname === 'localhost' || hostname === '::1' || hostname === '[::1]' || /^127\./.test(hostname);
}

/** Link-local (169.254/16) means DHCP failed — not a usable route. */
export function isLinkLocalIPv4(address) {
  return /^169\.254\./.test(address);
}

/**
 * Asks the OS which local IPv4 address it would use for outbound traffic, i.e. the address on
 * the interface that holds the default route (on a phone hotspot: the hotspot Wi-Fi address).
 * Uses a UDP "connect", which only consults the routing table — no packet is sent.
 * Resolves null when there is no default route (offline) or on any error.
 */
export function detectPrimaryAddress({ probeHost = '192.0.2.1', timeoutMs = 1000 } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const socket = dgram.createSocket('udp4');
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // already closed
      }
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    socket.on('error', () => finish(null));
    try {
      socket.connect(53, probeHost, () => {
        try {
          const { address } = socket.address();
          finish(address && address !== '0.0.0.0' && !isLoopbackHost(address) ? address : null);
        } catch {
          finish(null);
        }
      });
    } catch {
      finish(null);
    }
  });
}

/**
 * Lists this machine's IPv4 LAN addresses, best candidate first. Nothing is hardcoded:
 * the list is rebuilt from the OS each call. `primaryAddress` (from detectPrimaryAddress)
 * marks the interface carrying the default route and ranks it first.
 */
export function listLanAddresses(interfaces = os.networkInterfaces(), { primaryAddress = null } = {}) {
  const candidates = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      const family = typeof entry.family === 'number' ? `IPv${entry.family}` : entry.family;
      if (family !== 'IPv4' || entry.internal || isLinkLocalIPv4(entry.address)) continue;
      const virtual = VIRTUAL_ADAPTER.test(name);
      const primary = entry.address === primaryAddress;
      let score = 0;
      if (isPrivateIPv4(entry.address)) score += 10;
      if (PREFERRED_ADAPTER.test(name) && !virtual) score += 5;
      if (virtual) score -= 20;
      if (primary && !virtual) score += 50;
      if (/^192\.168\./.test(entry.address)) score += 1;
      candidates.push({ address: entry.address, interface: name, netmask: entry.netmask ?? null, score, virtual, primary });
    }
  }
  return candidates.sort((a, b) => b.score - a.score || a.address.localeCompare(b.address));
}

/** Stable fingerprint of the usable addresses, used to detect network/IP changes. */
export function networkKey(candidates) {
  return candidates
    .filter((c) => !c.virtual)
    .map((c) => `${c.interface}=${c.address}${c.primary ? '*' : ''}`)
    .join('|');
}

/** Snapshot of the current network: ranked candidates with the default-route interface first. */
export async function readNetworkSnapshot({ getInterfaces = () => os.networkInterfaces(), detectPrimary = detectPrimaryAddress } = {}) {
  const primaryAddress = await detectPrimary();
  const candidates = listLanAddresses(getInterfaces(), { primaryAddress });
  const usable = candidates.filter((c) => !c.virtual);
  return { primaryAddress, candidates, usable, key: networkKey(candidates), takenAt: Date.now() };
}
