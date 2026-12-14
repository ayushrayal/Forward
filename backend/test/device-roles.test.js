import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import request from 'supertest';
import { MAX_BROWSER_SESSIONS_PER_PC } from '../src/features/auth/browser-session.service.js';
import { makeFakeNetwork, pairPc, startTestHub } from './helpers.js';

// Requests reach the hub through Vite's proxy on this PC, which forwards the real client IP.
const whoamiFrom = (ctx, clientIp) => {
  const req = request(ctx.hub.app).get('/api/discovery/whoami');
  return clientIp ? req.set('x-forwarded-for', clientIp) : req;
};

describe('device role hints (signed-out browsers)', () => {
  let ctx;
  afterEach(() => ctx?.close());

  test('a browser on the hub PC itself (localhost) is recognised as being on a PC', async () => {
    const net = makeFakeNetwork({ 'Wi-Fi': '10.71.4.23' }, '10.71.4.23');
    ctx = await startTestHub({}, { readSnapshot: net.read });
    const res = await whoamiFrom(ctx).expect(200);
    assert.deepEqual(res.body.data, { onPc: true, hubMachine: true, pcPaired: false });
  });

  test('the hub PC opened via its own LAN IP is still the hub PC', async () => {
    const net = makeFakeNetwork({ 'Wi-Fi': '10.71.4.23' }, '10.71.4.23');
    ctx = await startTestHub({}, { readSnapshot: net.read });
    const res = await whoamiFrom(ctx, '10.71.4.23').expect(200);
    assert.equal(res.body.data.onPc, true);
    assert.equal(res.body.data.hubMachine, true);
  });

  test('once its agent is paired, the hub PC reports pcPaired: true', async () => {
    const net = makeFakeNetwork({ 'Wi-Fi': '10.71.4.23' }, '10.71.4.23');
    ctx = await startTestHub({}, { readSnapshot: net.read });
    await pairPc(ctx, { network: { lanPort: 47101, addresses: [{ address: '10.71.4.23', interface: 'Wi-Fi' }] } });
    const res = await whoamiFrom(ctx).expect(200);
    assert.equal(res.body.data.pcPaired, true);
  });

  test('a phone (hotspot gateway IP) is not on a PC', async () => {
    const net = makeFakeNetwork({ 'Wi-Fi': '10.71.4.23' }, '10.71.4.23');
    ctx = await startTestHub({}, { readSnapshot: net.read });
    await pairPc(ctx);
    const res = await whoamiFrom(ctx, '10.71.4.1').expect(200);
    assert.deepEqual(res.body.data, { onPc: false, hubMachine: false, pcPaired: false });
  });

  test('a second paired PC is recognised by the LAN address its agent reported', async () => {
    const net = makeFakeNetwork({ 'Wi-Fi': '10.71.4.23' }, '10.71.4.23');
    ctx = await startTestHub({}, { readSnapshot: net.read });
    await pairPc(ctx, { name: 'Laptop 2', network: { lanPort: 47101, addresses: [{ address: '10.71.4.57', interface: 'Wi-Fi' }] } });
    const res = await whoamiFrom(ctx, '10.71.4.57').expect(200);
    assert.deepEqual(res.body.data, { onPc: true, hubMachine: false, pcPaired: true });
  });

  test('the hint grants nothing and reveals no names or IDs', async () => {
    ctx = await startTestHub();
    const paired = await pairPc(ctx, { name: 'Secret Laptop Name' });
    const res = await whoamiFrom(ctx).expect(200);
    const body = JSON.stringify(res.body);
    assert.ok(!body.includes('Secret Laptop Name') && !body.includes(paired.pcId));
    await request(ctx.hub.app).get('/api/devices').expect(401);
    await request(ctx.hub.app).get('/api/devices').set('x-forwarded-for', '127.0.0.1').expect(401);
  });

  test('X-Forwarded-For from a non-local client is ignored (cannot pose as the hub PC)', async () => {
    ctx = await startTestHub();
    // Direct socket from a LAN client would arrive with its own address; only the loopback proxy is trusted.
    const trustProxy = ctx.hub.app.get('trust proxy fn');
    assert.equal(trustProxy('10.71.4.1', 0), false);
    assert.equal(trustProxy('127.0.0.1', 0), true);
  });
});

describe('PC browser sign-in does not create duplicate identities', () => {
  let ctx;
  afterEach(() => ctx?.close());

  test('repeated "Open dashboard" sign-ins (localhost, LAN origin, refreshes) reuse the PC device and cap its browser sessions', async () => {
    ctx = await startTestHub();
    const paired = await pairPc(ctx);
    const tokens = [];
    for (let i = 0; i < MAX_BROWSER_SESSIONS_PER_PC + 2; i += 1) {
      const ticket = await ctx.api('POST', '/api/auth/browser-tickets', { token: paired.pcToken, body: {} });
      const session = await ctx.api('POST', '/api/auth/browser-session', { body: { ticket: ticket.body.data.ticket } });
      assert.equal(session.body.data.device.id, paired.pcId, 'always the same PC device');
      tokens.push(session.body.data.deviceToken);
    }
    assert.equal(ctx.services.deviceService.list().length, 2, 'still one PC + one phone');
    const device = ctx.services.deviceService.getRaw(paired.pcId);
    assert.equal(device.credentials.filter((c) => c.kind === 'browser').length, MAX_BROWSER_SESSIONS_PER_PC);
    assert.equal(device.credentials.filter((c) => c.kind === 'agent').length, 1, 'agent credential untouched');

    assert.equal((await ctx.api('GET', '/api/devices/me', { token: tokens[0] })).status, 401, 'oldest session pruned');
    const newest = await ctx.api('GET', '/api/devices/me', { token: tokens.at(-1) });
    assert.equal(newest.body.data.device.type, 'windows');
    assert.equal(newest.body.data.credentialKind, 'browser');
    assert.equal((await ctx.api('GET', '/api/devices/me', { token: paired.pcToken })).status, 200);
  });
});
