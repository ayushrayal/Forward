import { Bonjour } from 'bonjour-service';
import { isPrivateIPv4, isLoopbackHost } from '../utils/network.js';
import { HubClient } from '../hub/hub-client.js';

/** Browses mDNS for _forward-hub._tcp for up to `timeoutMs`. Returns candidate base URLs. */
export function browseMdns({ timeoutMs, logger }) {
  return new Promise((resolve) => {
    const found = new Map();
    let bonjour;
    try {
      bonjour = new Bonjour({}, (error) => logger?.debug('mDNS error', { error: error?.message }));
    } catch (error) {
      logger?.warn('mDNS unavailable on this machine', { error });
      resolve([]);
      return;
    }
    const browser = bonjour.find({ type: 'forward-hub', protocol: 'tcp' }, (service) => {
      const ipv4 = (service.addresses ?? []).filter((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a));
      // Prefer private LAN addresses, ignore link-local.
      ipv4.sort((a, b) => Number(isPrivateIPv4(b)) - Number(isPrivateIPv4(a)));
      for (const address of ipv4) {
        if (address.startsWith('169.254.')) continue;
        const url = `http://${address}:${service.port}`;
        if (!found.has(url)) found.set(url, { url, hubId: service.txt?.hubid ?? null, source: 'mdns' });
      }
    });
    setTimeout(() => {
      try {
        browser.stop();
        bonjour.destroy();
      } catch {
        // ignore
      }
      resolve([...found.values()]);
    }, timeoutMs);
  });
}

async function probeHub(url) {
  try {
    const info = await new HubClient(url, { timeoutMs: 2500 }).get('/api/discovery');
    return info?.service === 'forward-hub' ? info : null;
  } catch {
    return null;
  }
}

/**
 * Finds the hub, in order:
 *   1. FORWARD_HUB_URL (explicit configuration always wins)
 *   2. the last hub URL that worked (survives restarts; may be stale if the hub's IP changed)
 *   3. mDNS (_forward-hub._tcp) — may be blocked on Android hotspots
 * If this agent is already paired, only a hub with the pinned hub ID is accepted.
 */
export async function discoverHub({ configuredUrl, lastKnown, pinnedHubId, timeoutMs, logger, browse = browseMdns }) {
  const tried = [];
  const accept = async (candidate) => {
    tried.push(`${candidate.url} (${candidate.source})`);
    const info = await probeHub(candidate.url);
    if (!info) return null;
    if (pinnedHubId && info.hubId !== pinnedHubId) {
      logger?.warn(`Ignoring a different Forward hub at ${candidate.url} (this PC is paired with another hub)`);
      return null;
    }
    return { url: candidate.url, info, source: candidate.source };
  };

  if (configuredUrl) {
    const result = await accept({ url: configuredUrl, source: 'FORWARD_HUB_URL' });
    if (result) return result;
    logger?.warn(`Configured FORWARD_HUB_URL ${configuredUrl} did not answer as a Forward hub; trying other methods`);
  }
  if (lastKnown?.url && lastKnown.url !== configuredUrl) {
    const result = await accept({ url: lastKnown.url, source: 'last-known' });
    if (result) return result;
  }

  logger?.info(`Searching the local network for a Forward hub via mDNS (${Math.round(timeoutMs / 1000)}s)…`);
  const candidates = await browse({ timeoutMs, logger });
  // A hub we're pinned to ranks first; otherwise keep mDNS order.
  candidates.sort((a, b) => Number(b.hubId === pinnedHubId) - Number(a.hubId === pinnedHubId));
  for (const candidate of candidates) {
    const result = await accept(candidate);
    if (result) return result;
  }

  return { url: null, tried };
}

/** Picks the dashboard URL best suited to the phone: same host the agent reached the hub on, if it's a LAN IP. */
export function rankFrontendUrls(frontendUrls, hubUrl) {
  if (!hubUrl) return frontendUrls;
  const hubHost = new URL(hubUrl).hostname;
  if (isLoopbackHost(hubHost)) return frontendUrls;
  return [...frontendUrls].sort((a, b) => Number(new URL(b).hostname === hubHost) - Number(new URL(a).hostname === hubHost));
}
