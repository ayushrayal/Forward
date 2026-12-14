import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { detectPrimaryAddress, listLanAddresses } from '../src/shared/utils/network.js';
import { publicProfileWarnings } from '../src/shared/utils/windows-network-profile.js';
import { makeFakeNetwork, once, pairPc, randomInstallId, sleep, startTestHub } from './helpers.js';

const iface = (address) => [{ family: 'IPv4', address, internal: false }];

describe('network detection (Windows adapter names)', () => {
  test('the default-route interface ranks first, even over another real adapter', () => {
    const ranked = listLanAddresses(
      { Ethernet: iface('192.168.1.212'), 'Wi-Fi': iface('10.71.4.23') },
      { primaryAddress: '10.71.4.23' },
    );
    assert.equal(ranked[0].address, '10.71.4.23');
    assert.equal(ranked[0].primary, true);
  });

  test('Windows Wi-Fi Direct / Mobile Hotspot adapters ("Local Area Connection* N") are treated as virtual', () => {
    const ranked = listLanAddresses({
      'Local Area Connection* 10': iface('192.168.137.1'),
      'Wi-Fi': iface('10.71.4.23'),
      'vEthernet (WSL (Hyper-V firewall))': iface('172.29.160.1'),
    });
    assert.equal(ranked[0].address, '10.71.4.23');
    assert.equal(ranked.find((c) => c.address === '192.168.137.1').virtual, true);
    assert.equal(ranked.find((c) => c.address === '172.29.160.1').virtual, true);
  });

  test('loopback and link-local addresses are never offered', () => {
    const ranked = listLanAddresses({
      'Loopback Pseudo-Interface 1': [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
      'Wi-Fi': iface('169.254.3.9'),
    });
    assert.deepEqual(ranked, []);
  });

  test('detectPrimaryAddress returns an IPv4 or null and never throws', async () => {
    const address = await detectPrimaryAddress();
    assert.ok(address === null || /^\d+\.\d+\.\d+\.\d+$/.test(address));
  });

  test('warns when the active network is Public in Windows', () => {
    const usable = [{ interface: 'Wi-Fi', address: '10.71.4.23' }];
    const warnings = publicProfileWarnings(
      [
        { interface: 'Wi-Fi', network: 'Ayush Pixel', category: 'Public' },
        { interface: 'Ethernet', network: 'Office', category: 'Public' },
      ],
      usable,
    );
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /Ayush Pixel.*PUBLIC.*Private/s);
    assert.deepEqual(publicProfileWarnings([{ interface: 'Wi-Fi', network: 'Home', category: 'Private' }], usable), []);
  });
});

describe('hub follows network changes (home Wi-Fi → phone hotspot)', () => {
  let ctx;
  afterEach(() => ctx?.close());

  test('advertised URLs switch to the new IP; devices, IDs and credentials are untouched', async () => {
    const net = makeFakeNetwork({ 'Wi-Fi': '192.168.1.212' }, '192.168.1.212');
    ctx = await startTestHub({ network: { checkIntervalMs: 100 } }, { readSnapshot: net.read });

    const before = await ctx.api('GET', '/api/discovery');
    assert.deepEqual(before.body.data.frontendUrls, ['http://192.168.1.212:5173']);
    assert.equal(before.body.data.primaryInterface.address, '192.168.1.212');

    const paired = await pairPc(ctx);
    const phone = ctx.connect(paired.phoneToken);
    await once(phone, 'devices:snapshot');
    const announced = once(phone, 'hub:network', 3000);

    net.set({ 'Wi-Fi': '10.71.4.23' }, '10.71.4.23'); // laptop joined the phone's hotspot
    const event = await announced;
    assert.deepEqual(event.frontendUrls, ['http://10.71.4.23:5173']);
    assert.equal(event.backendUrls[0], `http://10.71.4.23:${ctx.hub.port}`);

    const after = await ctx.api('GET', '/api/discovery');
    assert.deepEqual(after.body.data.frontendUrls, ['http://10.71.4.23:5173']);
    const list = await ctx.api('GET', '/api/devices', { token: paired.phoneToken });
    assert.equal(list.status, 200, 'existing credentials still work');
    assert.deepEqual(list.body.data.devices.map((d) => d.id).sort(), [paired.pcId, paired.phoneId].sort());
  });

  test('pairing status carries the current dashboard URLs so an open QR code can be refreshed', async () => {
    const net = makeFakeNetwork({ 'Wi-Fi': '192.168.1.212' }, '192.168.1.212');
    ctx = await startTestHub({ network: { checkIntervalMs: 100 } }, { readSnapshot: net.read });
    const session = await ctx.api('POST', '/api/pairing/sessions', { body: { deviceName: 'Laptop', installId: randomInstallId() } });
    assert.deepEqual(session.body.data.pairingUrls, [`http://192.168.1.212:5173/pair?code=${session.body.data.code}`]);

    net.set({ 'Wi-Fi': '10.71.4.23' }, '10.71.4.23');
    await sleep(400);
    const status = await ctx.api('GET', `/api/pairing/sessions/${session.body.data.sessionId}`, {
      headers: { 'x-pairing-secret': session.body.data.sessionSecret },
    });
    assert.deepEqual(status.body.data.frontendUrls, ['http://10.71.4.23:5173']);
  });

  test('with no LAN address the hub offers no pairing URL rather than localhost', async () => {
    const net = makeFakeNetwork({});
    ctx = await startTestHub({}, { readSnapshot: net.read });
    const session = await ctx.api('POST', '/api/pairing/sessions', { body: { deviceName: 'Laptop', installId: randomInstallId() } });
    assert.deepEqual(session.body.data.pairingUrls, []);
    assert.ok(!JSON.stringify(session.body.data).includes('127.0.0.1'));
  });

  test('virtual adapters never end up in pairing URLs', async () => {
    const net = makeFakeNetwork({ 'Local Area Connection* 2': '192.168.137.1', 'vEthernet (Default Switch)': '172.20.0.1', 'Wi-Fi': '10.71.4.23' });
    ctx = await startTestHub({}, { readSnapshot: net.read });
    const res = await ctx.api('GET', '/api/discovery');
    assert.deepEqual(res.body.data.frontendUrls, ['http://10.71.4.23:5173']);
  });
});
