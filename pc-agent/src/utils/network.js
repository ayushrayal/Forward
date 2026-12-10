// Kept in sync with backend/src/shared/utils/network.js (no shared package in Phase 1).
import os from 'node:os';

// Adapters that are almost never the route a phone will use: hypervisors, containers, VPNs.
const VIRTUAL_ADAPTER = /vethernet|virtualbox|vmware|vmnet|hyper-v|wsl|docker|br-|veth|loopback|bluetooth|tailscale|zerotier|utun|tun\d|tap\d|vpn|npcap/i;
const PREFERRED_ADAPTER = /wi-?fi|wireless|wlan|wlp|en\d|eth|ethernet|local area connection/i;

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
 * Lists this machine's IPv4 LAN addresses, best candidate first. Nothing is hardcoded:
 * the list is rebuilt from the OS each call, so IP changes are picked up automatically.
 */
export function listLanAddresses(interfaces = os.networkInterfaces()) {
  const candidates = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      const family = typeof entry.family === 'number' ? `IPv${entry.family}` : entry.family;
      if (family !== 'IPv4' || entry.internal || isLinkLocalIPv4(entry.address)) continue;
      let score = 0;
      if (isPrivateIPv4(entry.address)) score += 10;
      if (PREFERRED_ADAPTER.test(name)) score += 5;
      if (VIRTUAL_ADAPTER.test(name)) score -= 20;
      if (/^192\.168\./.test(entry.address)) score += 1;
      candidates.push({ address: entry.address, interface: name, score, virtual: VIRTUAL_ADAPTER.test(name) });
    }
  }
  return candidates.sort((a, b) => b.score - a.score || a.address.localeCompare(b.address));
}
