import { Bonjour } from 'bonjour-service';
import { isLoopbackHost, isPrivateIPv4 } from '../utils/network.js';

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
      ipv4.sort((a, b) => Number(isPrivateIPv4(b)) - Number(isPrivateIPv4(a)));
      for (const address of ipv4) {
        if (address.startsWith('169.254.')) continue;
        const url = `http://${address}:${service.port}`;
        if (!found.has(url)) found.set(url, { url, hubId: service.txt?.hubid ?? null });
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

function describeFailure(error) {
  const code = error?.cause?.code ?? error?.code;
  if (error?.name === 'TimeoutError' || code === 'UND_ERR_CONNECT_TIMEOUT') return 'timed out (no device answering at that address)';
  if (code === 'ECONNREFUSED') return 'connection refused (device is there, but no hub is listening on that port)';
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return 'unreachable from this network (address belongs to another network)';
  if (code === 'ECONNRESET') return 'connection reset';
  if (/bad port/i.test(error?.cause?.message ?? '')) return 'port is blocked for HTTP clients; use a different port';
  return code || error?.message || 'no response';
}

/** Asks `url` whether it is a Forward hub. Returns { ok, info } or { ok: false, reason }. */
export async function probeHub(url, { timeoutMs = 2500 } = {}) {
  try {
    const response = await fetch(`${url}/api/discovery`, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
    const payload = await response.json().catch(() => null);
    if (payload?.success && payload.data?.service === 'forward-hub') return { ok: true, info: payload.data };
    return { ok: false, reason: `answered, but it is not a Forward hub (HTTP ${response.status})` };
  } catch (error) {
    return { ok: false, reason: describeFailure(error) };
  }
}

/** Hosts of the /24 around each usable address (own address excluded). Bigger subnets are limited to that /24. */
export function subnetHosts(usableCandidates) {
  const hosts = [];
  const seen = new Set();
  for (const { address } of usableCandidates) {
    if (!isPrivateIPv4(address)) continue;
    const prefix = address.split('.').slice(0, 3).join('.');
    if (seen.has(prefix)) continue;
    seen.add(prefix);
    for (let i = 1; i <= 254; i += 1) {
      const host = `${prefix}.${i}`;
      if (host !== address) hosts.push(host);
    }
  }
  return hosts;
}

/** Probes many hosts in parallel batches; returns hubs found (stops at the first accepted one). */
export async function scanForHubs({ hosts, port, timeoutMs, accept, batchSize = 64, probe = probeHub }) {
  for (let i = 0; i < hosts.length; i += batchSize) {
    const batch = hosts.slice(i, i + batchSize);
    const results = await Promise.all(batch.map(async (host) => ({ url: `http://${host}:${port}`, result: await probe(`http://${host}:${port}`, { timeoutMs }) })));
    for (const { url, result } of results) {
      if (result.ok && accept(result.info)) return { url, info: result.info };
    }
  }
  return null;
}

/**
 * Finds the hub. Order:
 *   1. FORWARD_HUB_URL              — explicit configuration
 *   2. this PC (127.0.0.1)          — the hub usually runs on the same laptop; loopback never goes stale
 *   3. stored hub URL               — validated; if it no longer answers it is reported stale and dropped
 *   4. mDNS _forward-hub._tcp       — often blocked on phone hotspots / Public networks
 *   5. subnet scan of this PC's /24 — finds a hub on another PC when multicast is blocked
 * Once paired, only a hub with the pinned hub ID is accepted. Every attempt is recorded with a
 * reason so failures can be diagnosed.
 */
export async function discoverHub({
  configuredUrl,
  storedUrl,
  pinnedHubId,
  localPort,
  usableCandidates = [],
  timeoutMs,
  enableScan = true,
  scanTimeoutMs = 700,
  logger,
  browse = browseMdns,
  scan = scanForHubs,
}) {
  const attempts = [];
  let staleStored = null;
  const acceptInfo = (info) => !pinnedHubId || info.hubId === pinnedHubId;

  const tryUrl = async (url, method) => {
    const result = await probeHub(url);
    if (!result.ok) {
      attempts.push({ method, url, reason: result.reason });
      return null;
    }
    if (!acceptInfo(result.info)) {
      attempts.push({ method, url, reason: 'a different Forward hub (this PC is paired with another one)' });
      return null;
    }
    return { url, info: result.info, source: method };
  };

  const finish = (found) => ({ ...found, attempts, staleStored });

  if (configuredUrl) {
    const found = await tryUrl(configuredUrl, 'FORWARD_HUB_URL');
    if (found) return finish(found);
  }

  if (localPort) {
    const localUrl = `http://127.0.0.1:${localPort}`;
    if (localUrl !== configuredUrl) {
      const found = await tryUrl(localUrl, 'this PC');
      if (found) return finish(found);
    }
  }

  if (storedUrl && storedUrl !== configuredUrl && !isLoopbackHost(new URL(storedUrl).hostname)) {
    const found = await tryUrl(storedUrl, 'stored URL');
    if (found) return finish(found);
    staleStored = { url: storedUrl, reason: attempts.at(-1).reason };
  }

  logger?.info(`Searching for a Forward hub via mDNS (${Math.round(timeoutMs / 1000)}s)…`);
  const mdnsCandidates = await browse({ timeoutMs, logger });
  if (mdnsCandidates.length === 0) attempts.push({ method: 'mDNS', url: '_forward-hub._tcp', reason: 'no hub announced itself (multicast may be blocked)' });
  mdnsCandidates.sort((a, b) => Number(b.hubId === pinnedHubId) - Number(a.hubId === pinnedHubId));
  for (const candidate of mdnsCandidates) {
    const found = await tryUrl(candidate.url, 'mDNS');
    if (found) return finish(found);
  }

  if (enableScan && localPort) {
    const hosts = subnetHosts(usableCandidates);
    if (hosts.length) {
      const prefixes = [...new Set(hosts.map((h) => `${h.split('.').slice(0, 3).join('.')}.0/24`))];
      logger?.info(`Scanning ${prefixes.join(', ')} for a hub on port ${localPort}…`);
      const found = await scan({ hosts, port: localPort, timeoutMs: scanTimeoutMs, accept: acceptInfo });
      if (found) return finish({ ...found, source: 'subnet scan' });
      attempts.push({ method: 'subnet scan', url: `${prefixes.join(', ')} :${localPort}`, reason: 'no hub answered (other devices may be isolated by the hotspot)' });
    }
  }

  return finish({ url: null, info: null, source: null });
}

/** Picks the dashboard URL best suited to the phone: same host the agent reached the hub on, if it's a LAN IP. */
export function rankFrontendUrls(frontendUrls, hubUrl) {
  if (!hubUrl) return frontendUrls;
  const hubHost = new URL(hubUrl).hostname;
  if (isLoopbackHost(hubHost)) return frontendUrls;
  return [...frontendUrls].sort((a, b) => Number(new URL(b).hostname === hubHost) - Number(new URL(a).hostname === hubHost));
}
