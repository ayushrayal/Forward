import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { startTestHub } from '../../backend/test/helpers.js';
import { ForwardAgent } from '../src/agent.js';
import { createAgentConfig } from '../src/config/env.js';
import { discoverHub } from '../src/discovery/hub-discovery.js';
import { createLogger } from '../src/utils/logger.js';
import { listLanAddresses } from '../src/utils/network.js';

async function until(predicate, { timeoutMs = 8000, label = 'condition' } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await predicate();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function makeAgent(hubUrl, name, dataDir) {
  const dir = dataDir ?? (await fs.mkdtemp(path.join(os.tmpdir(), 'forward-agent-it-')));
  const config = createAgentConfig(
    {},
    {
      hubUrl,
      deviceName: name,
      dataDir: dir,
      lanHost: '127.0.0.1',
      lanPort: 0,
      pairingPollIntervalMs: 100,
      discoveryTimeoutMs: 300,
      interactive: false,
    },
  );
  const agent = new ForwardAgent({ config, logger: createLogger({ level: 'silent' }), terminal: false });
  await agent.start();
  return { agent, dir };
}

/** Plays the phone: reads the code the agent displays, claims it, PC approves. */
async function pairThroughAgent(ctx, agent, { phoneToken, phoneName = 'Pixel 8' } = {}) {
  const pairing = await until(() => agent.snapshot().pairing?.displayCode && agent.snapshot().pairing, { label: 'pairing code' });
  // A QR/pairing URL needs a LAN address; on a machine with no network (e.g. Wi-Fi off) it is null by design.
  if (listLanAddresses().some((candidate) => !candidate.virtual)) {
    assert.match(pairing.pairingUrl ?? '', /\/pair\?code=[0-9A-Z]{8}$/);
  } else {
    assert.equal(pairing.pairingUrl, null);
  }
  const claim = await ctx.api('POST', '/api/pairing/claim', { body: { code: pairing.displayCode, deviceName: phoneName }, token: phoneToken });
  assert.equal(claim.status, 202);
  const pending = await until(() => agent.snapshot().pendingConfirmation, { label: 'confirmation prompt' });
  assert.equal(pending.verificationCode, claim.body.data.verificationCode, 'both screens show the same number');
  assert.equal(agent.answerConfirmation(true), true);
  await until(() => agent.snapshot().phase === 'connected', { label: 'agent connected' });
  const status = await ctx.api('GET', `/api/pairing/claims/${claim.body.data.claimId}`, {
    headers: { 'x-claim-secret': claim.body.data.claimSecret },
  });
  return { phoneToken: status.body.data.deviceToken ?? phoneToken, pcId: agent.snapshot().deviceId };
}

describe('PC Agent against a real hub', () => {
  const cleanups = [];
  afterEach(async () => {
    while (cleanups.length) await cleanups.pop()();
  });

  test('pairs, comes online with its LAN address, and is verified reachable', async () => {
    const ctx = await startTestHub();
    cleanups.push(() => ctx.close());
    const { agent, dir } = await makeAgent(ctx.baseUrl, 'Desk PC');
    cleanups.push(async () => {
      await agent.stop();
      await fs.rm(dir, { recursive: true, force: true });
    });

    const { phoneToken, pcId } = await pairThroughAgent(ctx, agent);
    const pc = await until(async () => {
      const res = await ctx.api('GET', `/api/devices/${pcId}`, { token: phoneToken });
      return res.body.data.device.status === 'online' && res.body.data.device;
    }, { label: 'PC online' });
    assert.equal(pc.name, 'Desk PC');
    assert.equal(pc.type, 'windows');
    assert.equal(pc.network.lanPort, agent.lanPort);

    // Stored credential is encrypted, not plaintext.
    const state = JSON.parse(await fs.readFile(path.join(dir, 'agent-state.json'), 'utf8'));
    assert.equal(state.device.id, pcId);
    assert.ok(state.credential.scheme);
    assert.ok(!JSON.stringify(state).includes(agent.token));
  });

  test('two agents → two individually identifiable PCs; stopping one shows it offline', async () => {
    const ctx = await startTestHub();
    cleanups.push(() => ctx.close());
    const a = await makeAgent(ctx.baseUrl, 'Desk PC');
    const b = await makeAgent(ctx.baseUrl, 'Desk PC'); // same name on purpose
    cleanups.push(async () => {
      await a.agent.stop();
      await b.agent.stop();
      await fs.rm(a.dir, { recursive: true, force: true });
      await fs.rm(b.dir, { recursive: true, force: true });
    });

    const first = await pairThroughAgent(ctx, a.agent);
    const second = await pairThroughAgent(ctx, b.agent, { phoneToken: first.phoneToken });
    assert.notEqual(first.pcId, second.pcId);

    const list = await ctx.api('GET', '/api/devices', { token: first.phoneToken });
    const pcs = list.body.data.devices.filter((d) => d.type === 'windows');
    assert.equal(pcs.length, 2);
    assert.equal(list.body.data.devices.filter((d) => d.type === 'android').length, 1, 'phone kept one identity');

    await b.agent.stop();
    await until(async () => {
      const res = await ctx.api('GET', `/api/devices/${second.pcId}`, { token: first.phoneToken });
      return res.body.data.device.status === 'offline';
    }, { label: 'second PC offline' });
    const stillOnline = await ctx.api('GET', `/api/devices/${first.pcId}`, { token: first.phoneToken });
    assert.equal(stillOnline.body.data.device.status, 'online');
  });

  test('restarting the agent reconnects with the stored credential and the same device ID', async () => {
    const ctx = await startTestHub();
    cleanups.push(() => ctx.close());
    const first = await makeAgent(ctx.baseUrl, 'Desk PC');
    const { phoneToken, pcId } = await pairThroughAgent(ctx, first.agent);
    await first.agent.stop();

    const again = await makeAgent(ctx.baseUrl, 'Desk PC', first.dir);
    cleanups.push(async () => {
      await again.agent.stop();
      await fs.rm(first.dir, { recursive: true, force: true });
    });
    await until(() => again.agent.snapshot().phase === 'connected', { label: 'reconnected' });
    assert.equal(again.agent.snapshot().deviceId, pcId);
    assert.equal(again.agent.snapshot().pairing, null, 'no new pairing needed');
    const res = await ctx.api('GET', `/api/devices/${pcId}`, { token: phoneToken });
    assert.equal(res.body.data.device.status === 'online' || res.body.data.device.status === 'offline', true);
    await until(async () => (await ctx.api('GET', `/api/devices/${pcId}`, { token: phoneToken })).body.data.device.status === 'online', {
      label: 'online after restart',
    });
  });

  test('when the PC is removed on the phone, the agent drops its credential and offers pairing again', async () => {
    const ctx = await startTestHub();
    cleanups.push(() => ctx.close());
    const { agent, dir } = await makeAgent(ctx.baseUrl, 'Desk PC');
    cleanups.push(async () => {
      await agent.stop();
      await fs.rm(dir, { recursive: true, force: true });
    });
    const { phoneToken, pcId } = await pairThroughAgent(ctx, agent);

    await ctx.api('DELETE', `/api/devices/${pcId}`, { token: phoneToken });
    await until(() => agent.snapshot().phase === 'pairing' && agent.snapshot().pairing?.displayCode, { label: 'back to pairing' });
    assert.equal(agent.snapshot().paired, false);
    const state = JSON.parse(await fs.readFile(path.join(dir, 'agent-state.json'), 'utf8'));
    assert.equal(state.credential, null);
  });

  test('discovery: configured URL wins; a hub with a different ID is refused once paired; mDNS is the fallback', async () => {
    const ctx = await startTestHub();
    cleanups.push(() => ctx.close());

    const found = await discoverHub({ configuredUrl: ctx.baseUrl, timeoutMs: 100, browse: async () => [] });
    assert.equal(found.url, ctx.baseUrl);
    assert.equal(found.source, 'FORWARD_HUB_URL');

    const pinnedElsewhere = await discoverHub({
      configuredUrl: ctx.baseUrl,
      pinnedHubId: 'hub_someOtherHubXXXXXXXXXX',
      timeoutMs: 100,
      browse: async () => [],
    });
    assert.equal(pinnedElsewhere.url, null);

    const viaMdns = await discoverHub({
      configuredUrl: 'http://127.0.0.1:1',
      timeoutMs: 100,
      browse: async () => [{ url: ctx.baseUrl, hubId: ctx.hub.hubIdentity.hubId }],
    });
    assert.equal(viaMdns.url, ctx.baseUrl);
    assert.equal(viaMdns.source, 'mDNS');
  });
});
