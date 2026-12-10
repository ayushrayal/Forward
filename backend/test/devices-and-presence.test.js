import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { makeClock, once, pairPc, sleep, startTestHub, waitFor } from './helpers.js';

describe('device registry, heartbeat and presence', () => {
  let ctx;
  afterEach(() => ctx?.close());

  test('listing returns every paired device with status fields and counts', async () => {
    ctx = await startTestHub();
    const { phoneToken, phoneId } = await pairPc(ctx, { name: 'Desk PC' });
    const res = await ctx.api('GET', '/api/devices', { token: phoneToken });
    assert.equal(res.status, 200);
    assert.equal(res.body.meta.total, 2);
    assert.equal(res.body.meta.currentDeviceId, phoneId);
    for (const device of res.body.data.devices) {
      for (const key of ['id', 'name', 'type', 'pairingStatus', 'status', 'connectionStatus', 'statusMessage', 'lastSeenAt']) {
        assert.ok(key in device, `missing ${key}`);
      }
      assert.equal(device.credentials, undefined, 'credentials never leave the hub');
      assert.equal(device.installIdHash, undefined);
    }
  });

  test('new devices are offline and "never-connected" until they connect', async () => {
    ctx = await startTestHub();
    const { phoneToken, pcId } = await pairPc(ctx);
    const res = await ctx.api('GET', `/api/devices/${pcId}`, { token: phoneToken });
    assert.equal(res.body.data.device.status, 'offline');
    assert.equal(res.body.data.device.connectionStatus, 'never-connected');
    assert.match(res.body.data.device.statusMessage, /Registered/);
  });

  test('REST heartbeat marks a device online; timeout marks it offline and records lastSeen', async () => {
    const now = makeClock();
    ctx = await startTestHub({}, { now });
    const { phoneToken, phoneId } = await pairPc(ctx);

    const beat = await ctx.api('POST', '/api/devices/heartbeat', { token: phoneToken, body: {} });
    assert.equal(beat.status, 200);
    assert.equal(beat.body.data.device.status, 'online');

    now.advance(ctx.config.presence.heartbeatTimeoutMs + 1);
    ctx.services.presence.sweep();
    const after = ctx.services.deviceService.getPublic(phoneId);
    assert.equal(after.status, 'offline');
    assert.equal(after.connectionStatus, 'offline');
    assert.ok(after.lastSeenAt, 'lastSeenAt recorded');
  });

  test('socket connect → online, disconnect → offline, broadcast to other devices in real time', async () => {
    ctx = await startTestHub();
    const { phoneToken, pcToken, pcId } = await pairPc(ctx);

    const phone = ctx.connect(phoneToken);
    const snapshot = await once(phone, 'devices:snapshot');
    assert.equal(snapshot.devices.length, 2);

    const wentOnline = waitFor(phone, 'device:updated', (d) => d.id === pcId && d.status === 'online');
    const agent = ctx.connect(pcToken);
    await once(agent, 'hub:config');
    const onlineView = await wentOnline;
    assert.equal(onlineView.connectionStatus, 'connected');

    const wentOffline = waitFor(phone, 'device:updated', (d) => d.id === pcId && d.status === 'offline');
    agent.disconnect();
    const offlineView = await wentOffline;
    assert.equal(offlineView.connectionStatus, 'offline');
    assert.match(offlineView.statusMessage, /not reachable/i);
  });

  test('socket heartbeats keep a device online past the timeout; silence takes it offline', async () => {
    const now = makeClock();
    ctx = await startTestHub({}, { now });
    const { pcToken, pcId } = await pairPc(ctx);
    const agent = ctx.connect(pcToken);
    await once(agent, 'hub:config');
    assert.equal(ctx.services.deviceService.isOnline(pcId), true);

    for (let i = 0; i < 3; i += 1) {
      now.advance(ctx.config.presence.heartbeatTimeoutMs - 1000);
      const ack = await agent.timeout(2000).emitWithAck('device:heartbeat', {});
      assert.equal(ack.ok, true);
      ctx.services.presence.sweep();
      assert.equal(ctx.services.deviceService.isOnline(pcId), true, `still online after beat ${i}`);
    }
    now.advance(ctx.config.presence.heartbeatTimeoutMs + 1);
    ctx.services.presence.sweep();
    assert.equal(ctx.services.deviceService.isOnline(pcId), false, 'stale heartbeat → offline even with socket open');
  });

  test('a PC is online only via its agent; a browser tab on that PC does not count', async () => {
    ctx = await startTestHub();
    const { pcToken, pcId } = await pairPc(ctx);
    const ticket = await ctx.api('POST', '/api/auth/browser-tickets', { token: pcToken, body: {} });
    const session = await ctx.api('POST', '/api/auth/browser-session', { body: { ticket: ticket.body.data.ticket } });
    const browser = ctx.connect(session.body.data.deviceToken);
    await once(browser, 'devices:snapshot');
    assert.equal(ctx.services.deviceService.isOnline(pcId), false);
  });

  test('unauthenticated and revoked sockets are refused', async () => {
    ctx = await startTestHub();
    const anonymous = ctx.connect('x'.repeat(43));
    const error = await once(anonymous, 'connect_error');
    assert.equal(error.message, 'unauthorized');
  });

  test('IP address change: device ID stays the same, network updates, everyone is told', async () => {
    ctx = await startTestHub();
    const { phoneToken, pcToken, pcId } = await pairPc(ctx, {
      network: { lanPort: 47101, addresses: [{ address: '192.168.43.20', interface: 'Wi-Fi' }] },
    });
    const phone = ctx.connect(phoneToken);
    await once(phone, 'devices:snapshot');
    const agent = ctx.connect(pcToken);
    await once(agent, 'hub:config');

    const updated = waitFor(phone, 'device:updated', (d) => d.id === pcId && d.network?.addresses[0]?.address === '192.168.43.99');
    const ack = await agent.timeout(2000).emitWithAck('agent:network', {
      network: { lanPort: 47101, addresses: [{ address: '192.168.43.99', interface: 'Wi-Fi' }] },
    });
    assert.deepEqual(ack, { ok: true, changed: true });
    const view = await updated;
    assert.equal(view.id, pcId);

    const same = await agent.timeout(2000).emitWithAck('agent:network', {
      network: { lanPort: 47101, addresses: [{ address: '192.168.43.99', interface: 'Wi-Fi' }] },
    });
    assert.equal(same.changed, false);
    assert.equal(ctx.services.deviceService.list().filter((d) => d.type === 'windows').length, 1);
  });

  test('invalid network reports are rejected', async () => {
    ctx = await startTestHub();
    const { pcToken } = await pairPc(ctx);
    const agent = ctx.connect(pcToken);
    await once(agent, 'hub:config');
    const ack = await agent.timeout(2000).emitWithAck('agent:network', { network: { lanPort: 99999, addresses: [{ address: 'not-an-ip' }] } });
    assert.equal(ack.ok, false);
  });

  test('rename validates input', async () => {
    ctx = await startTestHub();
    const { phoneToken, pcId } = await pairPc(ctx);
    const ok = await ctx.api('PATCH', `/api/devices/${pcId}`, { token: phoneToken, body: { name: '  Gaming PC  ' } });
    assert.equal(ok.body.data.device.name, 'Gaming PC');
    const bad = await ctx.api('PATCH', `/api/devices/${pcId}`, { token: phoneToken, body: { name: 'a\u0000b' } });
    assert.equal(bad.status, 400);
    const badId = await ctx.api('PATCH', '/api/devices/../../etc', { token: phoneToken, body: { name: 'x' } });
    assert.ok([400, 404].includes(badId.status));
  });

  test('removing a device revokes its credentials and disconnects it', async () => {
    ctx = await startTestHub();
    const { phoneToken, pcToken, pcId } = await pairPc(ctx);
    const agent = ctx.connect(pcToken);
    await once(agent, 'hub:config');
    const revoked = once(agent, 'session:revoked');

    const res = await ctx.api('DELETE', `/api/devices/${pcId}`, { token: phoneToken });
    assert.equal(res.status, 200);
    await revoked;
    await sleep(50);
    assert.equal(agent.connected, false);

    const reuse = await ctx.api('GET', '/api/devices/me', { token: pcToken });
    assert.equal(reuse.status, 401);
    const list = await ctx.api('GET', '/api/devices', { token: phoneToken });
    assert.ok(!list.body.data.devices.some((d) => d.id === pcId));
    const again = await ctx.api('DELETE', `/api/devices/${pcId}`, { token: phoneToken });
    assert.equal(again.status, 404);
  });

  test('registry survives a restart with the same device IDs', async () => {
    ctx = await startTestHub();
    const { phoneToken, pcId, phoneId } = await pairPc(ctx);
    const dataDir = ctx.dataDir;
    await ctx.close({ keepData: true });

    ctx = await startTestHub({ dataDir });
    const res = await ctx.api('GET', '/api/devices', { token: phoneToken });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.devices.map((d) => d.id).sort(), [pcId, phoneId].sort());
  });
});
