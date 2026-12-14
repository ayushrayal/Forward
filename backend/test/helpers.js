import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { io } from 'socket.io-client';
import { createConfig } from '../src/config/env.js';
import { createHub } from '../src/hub.js';
import { readNetworkSnapshot } from '../src/shared/utils/network.js';

export function makeClock(start = Date.now()) {
  let current = start;
  const now = () => current;
  now.advance = (ms) => {
    current += ms;
  };
  return now;
}

export function randomInstallId() {
  return randomBytes(18).toString('base64url');
}

export async function startTestHub(overrides = {}, { now, readSnapshot, readProfiles } = {}) {
  const dataDir = overrides.dataDir ?? (await fs.mkdtemp(path.join(os.tmpdir(), 'forward-test-')));
  const config = createConfig(
    { NODE_ENV: 'test' },
    {
      dataDir,
      port: 0,
      host: '127.0.0.1',
      logLevel: 'silent',
      mdns: { enabled: false },
      rateLimit: { pairingClaimMax: 1000, pairingCreateMax: 1000 },
      ...overrides,
    },
  );
  const hub = await createHub({ config, now, ...(readSnapshot ? { readSnapshot } : {}), ...(readProfiles ? { readProfiles } : {}) });
  await hub.start();
  const baseUrl = `http://127.0.0.1:${hub.port}`;
  const sockets = [];

  async function api(method, urlPath, { body, token, headers = {} } = {}) {
    const response = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  }

  function connect(token, options = {}) {
    const socket = io(baseUrl, { auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true, ...options });
    sockets.push(socket);
    return socket;
  }

  return {
    hub,
    config,
    dataDir,
    baseUrl,
    api,
    connect,
    services: hub.services,
    async close({ keepData = false } = {}) {
      for (const socket of sockets) socket.disconnect();
      await hub.stop();
      if (!keepData) await fs.rm(dataDir, { recursive: true, force: true });
    },
  };
}

/** Runs the complete pairing flow: PC creates session → phone claims → PC approves. */
export async function pairPc(ctx, { name = 'Test PC', installId = randomInstallId(), phoneToken, phoneName = 'Pixel 8', network } = {}) {
  const session = await ctx.api('POST', '/api/pairing/sessions', {
    body: {
      deviceName: name,
      installId,
      agentVersion: '0.1.0',
      network: network ?? { lanPort: 47101, addresses: [{ address: '192.168.43.20', interface: 'Wi-Fi' }] },
    },
  });
  if (session.status !== 201) throw new Error(`create session failed: ${JSON.stringify(session.body)}`);
  const { sessionId, sessionSecret, code } = session.body.data;

  const claim = await ctx.api('POST', '/api/pairing/claim', { body: { code, deviceName: phoneName }, token: phoneToken });
  if (claim.status !== 202) throw new Error(`claim failed: ${JSON.stringify(claim.body)}`);
  const { claimId, claimSecret } = claim.body.data;

  const confirm = await ctx.api('POST', `/api/pairing/sessions/${sessionId}/confirm`, {
    body: { approve: true },
    headers: { 'x-pairing-secret': sessionSecret },
  });
  if (confirm.status !== 200) throw new Error(`confirm failed: ${JSON.stringify(confirm.body)}`);

  const claimStatus = await ctx.api('GET', `/api/pairing/claims/${claimId}`, { headers: { 'x-claim-secret': claimSecret } });
  return {
    installId,
    pcId: confirm.body.data.deviceId,
    pcToken: confirm.body.data.deviceToken,
    phoneId: claimStatus.body.data.device?.id,
    phoneToken: claimStatus.body.data.deviceToken ?? phoneToken,
    claimStatus: claimStatus.body.data,
    claimId,
    claimSecret,
    confirm: confirm.body.data,
  };
}

export function once(socket, event, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for "${event}"`)), timeoutMs);
    socket.once(event, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

/** Waits until predicate(payload) is true for an event. */
export function waitFor(socket, event, predicate, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for matching "${event}"`));
    }, timeoutMs);
    function handler(payload) {
      if (predicate(payload)) {
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(payload);
      }
    }
    socket.on(event, handler);
  });
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Simulated network for tests: build snapshots from fake OS interfaces through the real ranking
 * code. `net.set({ 'Wi-Fi': '10.71.4.23' }, '10.71.4.23')` switches networks.
 */
export function makeFakeNetwork(initial, primary = null) {
  let interfaces = {};
  let primaryAddress = null;
  const set = (map, primaryIp = null) => {
    interfaces = Object.fromEntries(
      Object.entries(map).map(([name, address]) => [name, [{ family: 'IPv4', address, internal: false, netmask: '255.255.255.0' }]]),
    );
    primaryAddress = primaryIp;
  };
  set(initial, primary);
  const read = () =>
    readNetworkSnapshot({ getInterfaces: () => interfaces, detectPrimary: async () => primaryAddress });
  return { read, set };
}
