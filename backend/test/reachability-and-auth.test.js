import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { afterEach, describe, test } from 'node:test';
import { createLanServer, pingProof } from '../../pc-agent/src/local-server/lan-server.js';
import { once, pairPc, startTestHub } from './helpers.js';

async function startAgentLan(getToken) {
  const lan = createLanServer({ host: '127.0.0.1', port: 0, getToken, version: 'test' });
  const port = await lan.start();
  return { lan, port };
}

describe('reachability checks and browser sessions', () => {
  let ctx;
  let lan;
  afterEach(async () => {
    await lan?.stop();
    lan = null;
    await ctx?.close();
  });

  test('hub verifies a reachable PC Agent by HMAC proof (real LAN endpoint)', async () => {
    ctx = await startTestHub();
    let token = null;
    const agentLan = await startAgentLan(() => token);
    lan = agentLan.lan;
    const paired = await pairPc(ctx, { network: { lanPort: agentLan.port, addresses: [{ address: '127.0.0.1', interface: 'lo' }] } });
    token = paired.pcToken;

    const agent = ctx.connect(paired.pcToken);
    await once(agent, 'hub:config');
    const res = await ctx.api('POST', `/api/devices/${paired.pcId}/probe`, { token: paired.phoneToken });
    assert.equal(res.body.data.reachability.state, 'reachable');
    assert.equal(res.body.data.device.connectionStatus, 'connected');
    assert.match(res.body.data.device.statusMessage, /Direct LAN route verified/);
  });

  test('a different machine answering at the old IP is not mistaken for the PC', async () => {
    ctx = await startTestHub();
    const impostor = await startAgentLan(() => 'some-other-devices-token-value-xxxxxxxxxx');
    lan = impostor.lan;
    const paired = await pairPc(ctx, { network: { lanPort: impostor.port, addresses: [{ address: '127.0.0.1', interface: 'lo' }] } });
    const agent = ctx.connect(paired.pcToken);
    await once(agent, 'hub:config');

    const res = await ctx.api('POST', `/api/devices/${paired.pcId}/probe`, { token: paired.phoneToken });
    assert.equal(res.body.data.reachability.state, 'unreachable');
    assert.match(res.body.data.reachability.reason, /different device/);
    assert.equal(res.body.data.device.connectionStatus, 'connected-no-direct-route');
  });

  test('a registered PC whose address does not answer is reported as unreachable', async () => {
    ctx = await startTestHub({ reachability: { probeTimeoutMs: 500 } });
    const paired = await pairPc(ctx, { network: { lanPort: 1, addresses: [{ address: '127.0.0.1', interface: 'lo' }] } });
    const agent = ctx.connect(paired.pcToken);
    await once(agent, 'hub:config');
    const res = await ctx.api('POST', `/api/devices/${paired.pcId}/probe`, { token: paired.phoneToken });
    assert.equal(res.body.data.reachability.state, 'unreachable');
    assert.match(res.body.data.device.statusMessage, /did not answer/);
  });

  test('browser direct-route check: challenge → agent proof → hub verification', async () => {
    ctx = await startTestHub();
    let token = null;
    const agentLan = await startAgentLan(() => token);
    lan = agentLan.lan;
    const paired = await pairPc(ctx, { network: { lanPort: agentLan.port, addresses: [{ address: '127.0.0.1', interface: 'lo' }] } });
    token = paired.pcToken;

    const challenge = await ctx.api('POST', `/api/devices/${paired.pcId}/direct-route/challenge`, { token: paired.phoneToken });
    assert.equal(challenge.status, 200);
    const url = challenge.body.data.candidates[0];
    const ping = await fetch(`${url}/forward/ping?challenge=${challenge.body.data.challenge}`).then((r) => r.json());
    assert.equal(ping.service, 'forward-agent');
    assert.equal(ping.proof, pingProof(paired.pcToken, challenge.body.data.challenge));

    const verify = await ctx.api('POST', `/api/devices/${paired.pcId}/direct-route/verify`, {
      token: paired.phoneToken,
      body: { challenge: challenge.body.data.challenge, proof: ping.proof, url, latencyMs: 3 },
    });
    assert.equal(verify.body.data.verified, true);

    const replay = await ctx.api('POST', `/api/devices/${paired.pcId}/direct-route/verify`, {
      token: paired.phoneToken,
      body: { challenge: challenge.body.data.challenge, proof: ping.proof, url, latencyMs: 3 },
    });
    assert.equal(replay.status, 400, 'challenges are single use');
  });

  test('LAN endpoint serves only /forward/ping and never the token', async () => {
    const token = randomBytes(32).toString('base64url');
    const agentLan = await startAgentLan(() => token);
    lan = agentLan.lan;
    const base = `http://127.0.0.1:${agentLan.port}`;
    assert.equal((await fetch(`${base}/`)).status, 404);
    assert.equal((await fetch(`${base}/forward/ping`, { method: 'POST' })).status, 404);
    const text = await (await fetch(`${base}/forward/ping?challenge=${'a'.repeat(32)}`)).text();
    assert.ok(!text.includes(token));
  });

  test('hub proves its identity to an agent before the agent sends its token', async () => {
    ctx = await startTestHub();
    const paired = await pairPc(ctx);
    const challenge = randomBytes(16).toString('hex');
    const res = await ctx.api('POST', '/api/discovery/verify', { body: { deviceId: paired.pcId, challenge } });
    const tokenHash = createHash('sha256').update(paired.pcToken).digest('hex');
    const expected = createHmac('sha256', Buffer.from(tokenHash, 'hex')).update(`hub:${challenge}`).digest('hex');
    assert.equal(res.body.data.proof, expected);
    const unknown = await ctx.api('POST', '/api/discovery/verify', { body: { deviceId: 'dev_AAAAAAAAAAAAAAAAAAAAAA', challenge } });
    assert.equal(unknown.status, 404);
  });

  test('PC browser sign-in: agent-only tickets, single use, signs in as the PC', async () => {
    ctx = await startTestHub();
    const paired = await pairPc(ctx);

    const fromPhone = await ctx.api('POST', '/api/auth/browser-tickets', { token: paired.phoneToken, body: {} });
    assert.equal(fromPhone.status, 403);

    const ticket = await ctx.api('POST', '/api/auth/browser-tickets', { token: paired.pcToken, body: {} });
    assert.equal(ticket.status, 201);
    const redeem = await ctx.api('POST', '/api/auth/browser-session', { body: { ticket: ticket.body.data.ticket } });
    assert.equal(redeem.status, 201);
    assert.equal(redeem.body.data.device.id, paired.pcId);

    const me = await ctx.api('GET', '/api/devices/me', { token: redeem.body.data.deviceToken });
    assert.equal(me.body.data.credentialKind, 'browser');

    const reuse = await ctx.api('POST', '/api/auth/browser-session', { body: { ticket: ticket.body.data.ticket } });
    assert.equal(reuse.status, 400);

    // Signing that browser out leaves the agent's own credential working.
    const out = await ctx.api('DELETE', '/api/auth/session', { token: redeem.body.data.deviceToken });
    assert.equal(out.status, 200);
    assert.equal((await ctx.api('GET', '/api/devices/me', { token: redeem.body.data.deviceToken })).status, 401);
    assert.equal((await ctx.api('GET', '/api/devices/me', { token: paired.pcToken })).status, 200);
  });
});
