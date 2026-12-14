import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { makeFakeNetwork, startTestHub } from '../../backend/test/helpers.js';
import { ForwardAgent } from '../src/agent.js';
import { createAgentConfig } from '../src/config/env.js';
import { createUiServer } from '../src/local-server/ui-server.js';
import { createLogger } from '../src/utils/logger.js';

async function until(predicate, { timeoutMs = 10_000, label = 'condition' } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await predicate();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

describe('"Open Forward dashboard on this PC" (agent → browser ticket)', () => {
  const cleanups = [];
  afterEach(async () => {
    while (cleanups.length) await cleanups.pop()();
  });

  async function setup({ pair = true } = {}) {
    const net = makeFakeNetwork({ 'Wi-Fi': '10.71.4.23' }, '10.71.4.23');
    const ctx = await startTestHub({}, { readSnapshot: net.read });
    cleanups.push(() => ctx.close());
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forward-link-'));
    const config = createAgentConfig(
      {},
      {
        hubUrl: '',
        localHubPort: ctx.hub.port,
        deviceName: 'Desk PC',
        dataDir: dir,
        lanHost: '127.0.0.1',
        lanPort: 0,
        pairingPollIntervalMs: 100,
        networkCheckIntervalMs: 100,
        interactive: false,
        subnetScan: false,
        readNetworkSnapshot: net.read,
        readNetworkProfiles: async () => [],
        discoveryOverrides: { browse: async () => [] },
      },
    );
    const agent = new ForwardAgent({ config, logger: createLogger({ level: 'silent' }), terminal: false });
    await agent.start();
    const ui = createUiServer({ agent, port: 0, logger: createLogger({ level: 'silent' }) });
    const uiPort = await ui.start();
    cleanups.push(async () => {
      await ui.stop();
      await agent.stop();
      await fs.rm(dir, { recursive: true, force: true });
    });

    if (pair) {
      const pairing = await until(() => agent.snapshot().pairing?.displayCode && agent.snapshot().pairing, { label: 'code' });
      await ctx.api('POST', '/api/pairing/claim', { body: { code: pairing.displayCode, deviceName: 'Pixel' } });
      await until(() => agent.snapshot().pendingConfirmation, { label: 'confirm prompt' });
      agent.answerConfirmation(true);
      await until(() => agent.snapshot().phase === 'connected', { label: 'connected' });
    }

    const page = await fetch(`http://127.0.0.1:${uiPort}/`).then((r) => r.text());
    const nonce = /const NONCE = "([^"]+)"/.exec(page)[1];
    const link = (body, headers = { 'x-forward-ui-nonce': nonce }) =>
      fetch(`http://127.0.0.1:${uiPort}/api/dashboard-link`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      }).then(async (r) => ({ status: r.status, body: await r.json() }));
    return { ctx, agent, link };
  }

  test('returns to the exact origin the browser came from: localhost, 127.0.0.1 or the hub LAN IP', async () => {
    const { ctx, link } = await setup();
    for (const origin of ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://10.71.4.23:5173']) {
      const res = await link({ returnOrigin: origin });
      assert.equal(res.status, 200, origin);
      assert.ok(res.body.data.url.startsWith(`${origin}/link?ticket=`), res.body.data.url);
      // The ticket really signs a browser in as this PC.
      const ticket = new URL(res.body.data.url).searchParams.get('ticket');
      const session = await ctx.api('POST', '/api/auth/browser-session', { body: { ticket } });
      assert.equal(session.body.data.device.type, 'windows');
      assert.equal(session.body.data.device.name, 'Desk PC');
    }
  });

  test('refuses to send a sign-in ticket to any other website, port or a URL with credentials', async () => {
    const { link } = await setup();
    for (const origin of ['https://evil.example', 'http://10.71.4.99:5173', 'http://localhost:8080', 'http://user:pw@localhost:5173', 'javascript:alert(1)']) {
      const res = await link({ returnOrigin: origin });
      assert.equal(res.status, 400, origin);
      assert.ok(!JSON.stringify(res.body).includes('ticket='), origin);
    }
  });

  test('requires the agent page nonce (other websites cannot request a link)', async () => {
    const { link } = await setup();
    const res = await link({ returnOrigin: 'http://localhost:5173' }, {});
    assert.equal(res.status, 403);
  });

  test('an unpaired PC gets a clear error instead of a link', async () => {
    const { link } = await setup({ pair: false });
    const res = await link({ returnOrigin: 'http://localhost:5173' });
    assert.equal(res.status, 400);
    assert.match(res.body.message, /not paired/i);
  });
});
