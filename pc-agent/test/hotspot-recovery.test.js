import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { makeFakeNetwork, startTestHub } from '../../backend/test/helpers.js';
import { ForwardAgent } from '../src/agent.js';
import { createAgentConfig } from '../src/config/env.js';
import { discoverHub, scanForHubs, subnetHosts } from '../src/discovery/hub-discovery.js';
import { createLogger } from '../src/utils/logger.js';

// An address that never answers (TEST-NET-3), standing in for "192.168.1.212 after leaving home Wi-Fi".
const STALE_URL = 'http://203.0.113.77:4000';

/** A local port with nothing listening on it. */
async function closedPort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function until(predicate, { timeoutMs = 10_000, label = 'condition' } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await predicate();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function makeAgent({ localHubPort, hubUrl = '', storedHub = null, net, extra = {} }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forward-hotspot-'));
  if (storedHub) {
    await fs.writeFile(
      path.join(dir, 'agent-state.json'),
      JSON.stringify({ version: 1, installId: 'install_abcdefghijklmnopqrst', hub: storedHub, device: null, credential: null }),
    );
  }
  const config = createAgentConfig(
    {},
    {
      hubUrl,
      deviceName: 'Laptop',
      dataDir: dir,
      lanHost: '127.0.0.1',
      lanPort: 0,
      localHubPort,
      pairingPollIntervalMs: 100,
      networkCheckIntervalMs: 100,
      discoveryTimeoutMs: 200,
      subnetScan: false,
      interactive: false,
      readNetworkSnapshot: net?.read,
      readNetworkProfiles: async () => [],
      discoveryOverrides: { browse: async () => [] },
      ...extra,
    },
  );
  const agent = new ForwardAgent({ config, logger: createLogger({ level: 'silent' }), terminal: false });
  await agent.start();
  return { agent, dir, cleanup: async () => { await agent.stop(); await fs.rm(dir, { recursive: true, force: true }); } };
}

async function pair(ctx, agent) {
  const pairing = await until(() => agent.snapshot().pairing?.displayCode && agent.snapshot().pairing, { label: 'pairing code' });
  const claim = await ctx.api('POST', '/api/pairing/claim', { body: { code: pairing.displayCode, deviceName: 'Pixel' } });
  await until(() => agent.snapshot().pendingConfirmation, { label: 'confirmation' });
  agent.answerConfirmation(true);
  await until(() => agent.snapshot().phase === 'connected', { label: 'connected' });
  const status = await ctx.api('GET', `/api/pairing/claims/${claim.body.data.claimId}`, { headers: { 'x-claim-secret': claim.body.data.claimSecret } });
  return { phoneToken: status.body.data.deviceToken, pcId: agent.snapshot().deviceId };
}

describe('hotspot / network-change recovery', () => {
  const cleanups = [];
  afterEach(async () => {
    while (cleanups.length) await cleanups.pop()();
  });

  test('REPRO: stored hub IP is stale after switching to the hotspot → agent still finds the hub on this PC', async () => {
    const ctx = await startTestHub();
    cleanups.push(() => ctx.close());
    const started = Date.now();
    const a = await makeAgent({ localHubPort: ctx.hub.port, storedHub: { url: STALE_URL, hubId: ctx.hub.hubIdentity.hubId, name: 'hub' } });
    cleanups.push(a.cleanup);

    await until(() => a.agent.snapshot().hub, { label: 'hub found' });
    assert.equal(a.agent.snapshot().hub.source, 'this PC');
    assert.equal(a.agent.snapshot().hub.url, `http://127.0.0.1:${ctx.hub.port}`);
    assert.ok(Date.now() - started < 3000, 'did not wait on the dead stored IP first');

    await pair(ctx, a.agent);
    const state = JSON.parse(await fs.readFile(path.join(a.dir, 'agent-state.json'), 'utf8'));
    assert.equal(state.hub.url, `http://127.0.0.1:${ctx.hub.port}`, 'the stale URL was replaced');
  });

  test('with no hub anywhere, the stale stored URL is reported, dropped, and every attempt is explained', async () => {
    const a = await makeAgent({ localHubPort: await closedPort(), storedHub: { url: STALE_URL, hubId: null, name: 'hub' } });
    cleanups.push(a.cleanup);
    const snap = await until(() => a.agent.snapshot().phase === 'hub-unreachable' && a.agent.snapshot(), { label: 'unreachable', timeoutMs: 15_000 });
    const methods = snap.attempts.map((x) => x.method);
    assert.deepEqual(methods, ['this PC', 'stored URL', 'mDNS']);
    assert.match(snap.attempts[0].reason, /refused/);
    assert.ok(snap.attempts.every((x) => x.reason));
    const state = JSON.parse(await fs.readFile(path.join(a.dir, 'agent-state.json'), 'utf8'));
    assert.equal(state.hub.url, null, 'stale IP is not trusted again');
  });

  test('laptop gets a new IP while paired: connection survives, hub learns the new address, device ID unchanged', async () => {
    const net = makeFakeNetwork({ 'Wi-Fi': '192.168.1.212' }, '192.168.1.212');
    const ctx = await startTestHub({ network: { checkIntervalMs: 100 } }, { readSnapshot: net.read });
    cleanups.push(() => ctx.close());
    const a = await makeAgent({ localHubPort: ctx.hub.port, net });
    cleanups.push(a.cleanup);
    const { phoneToken, pcId } = await pair(ctx, a.agent);

    net.set({ 'Wi-Fi': '10.71.4.23' }, '10.71.4.23'); // Windows moved to the phone hotspot
    const device = await until(async () => {
      const res = await ctx.api('GET', `/api/devices/${pcId}`, { token: phoneToken });
      return res.body.data.device.network?.addresses[0]?.address === '10.71.4.23' && res.body.data.device;
    }, { label: 'hub sees new PC address' });
    assert.equal(device.id, pcId);
    assert.equal(device.status, 'online');
    assert.equal(a.agent.snapshot().phase, 'connected');
    assert.equal(a.agent.snapshot().paired, true, 'no re-pairing needed');
  });

  test('IP changes while a QR code is showing: the QR switches to the new address, never localhost', async () => {
    const net = makeFakeNetwork({ 'Wi-Fi': '192.168.1.212' }, '192.168.1.212');
    const ctx = await startTestHub({ network: { checkIntervalMs: 100 } }, { readSnapshot: net.read });
    cleanups.push(() => ctx.close());
    const a = await makeAgent({ localHubPort: ctx.hub.port, net });
    cleanups.push(a.cleanup);

    const first = await until(() => a.agent.snapshot().pairing?.pairingUrl, { label: 'first QR' });
    assert.match(first, /^http:\/\/192\.168\.1\.212:5173\/pair\?code=/);
    const code = a.agent.snapshot().pairing.displayCode;

    net.set({ 'Wi-Fi': '10.71.4.23' }, '10.71.4.23');
    const second = await until(() => {
      const url = a.agent.snapshot().pairing?.pairingUrl;
      return url && url.includes('10.71.4.23') && url;
    }, { label: 'refreshed QR' });
    assert.match(second, /^http:\/\/10\.71\.4\.23:5173\/pair\?code=/);
    assert.equal(a.agent.snapshot().pairing.displayCode, code, 'same code, only the address changed');
    assert.ok(!second.includes('127.0.0.1') && !second.includes('localhost'));
  });

  test('discovery order: FORWARD_HUB_URL → this PC → stored → mDNS → subnet scan', async () => {
    const calls = [];
    const found = await discoverHub({
      configuredUrl: 'http://203.0.113.1:4000',
      storedUrl: STALE_URL,
      localPort: 4999,
      usableCandidates: [{ address: '10.71.4.23', interface: 'Wi-Fi' }],
      timeoutMs: 10,
      enableScan: true,
      browse: async () => {
        calls.push('mdns');
        return [];
      },
      scan: async ({ hosts, port }) => {
        calls.push(`scan ${hosts.length} hosts :${port}`);
        return { url: 'http://10.71.4.9:1', info: { hubId: 'hub_x', hubName: 'Other laptop' } };
      },
    });
    assert.deepEqual(found.attempts.map((x) => x.method), ['FORWARD_HUB_URL', 'this PC', 'stored URL', 'mDNS']);
    assert.deepEqual(calls, ['mdns', 'scan 253 hosts :4999']);
    assert.equal(found.source, 'subnet scan');
    assert.equal(found.url, 'http://10.71.4.9:1');
    assert.equal(found.staleStored.url, STALE_URL);
  });

  test('subnet scan covers this /24 only, skips own IP and public ranges, respects the hub pin', async () => {
    const hosts = subnetHosts([
      { address: '10.71.4.23' },
      { address: '203.0.113.5' }, // public: never scanned
    ]);
    assert.equal(hosts.length, 253);
    assert.ok(!hosts.includes('10.71.4.23'));
    assert.ok(hosts.every((h) => h.startsWith('10.71.4.')));

    const probe = async (url) =>
      url.includes('10.71.4.50') ? { ok: true, info: { hubId: 'hub_wrong' } } : url.includes('10.71.4.60') ? { ok: true, info: { hubId: 'hub_mine' } } : { ok: false };
    const found = await scanForHubs({ hosts, port: 4000, timeoutMs: 10, accept: (info) => info.hubId === 'hub_mine', probe });
    assert.equal(found.url, 'http://10.71.4.60:4000');
  });
});
