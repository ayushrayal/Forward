import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { makeClock, pairPc, randomInstallId, startTestHub } from './helpers.js';

describe('pairing', () => {
  let ctx;
  afterEach(() => ctx?.close());

  test('full flow registers the PC and the phone with permanent IDs and issues tokens once', async () => {
    ctx = await startTestHub();
    const result = await pairPc(ctx, { name: 'Desk PC', phoneName: 'Pixel 8' });

    assert.match(result.pcId, /^dev_[A-Za-z0-9_-]{22}$/);
    assert.match(result.phoneId, /^dev_[A-Za-z0-9_-]{22}$/);
    assert.notEqual(result.pcId, result.phoneId);
    assert.ok(result.pcToken.length >= 40);
    assert.ok(result.phoneToken.length >= 40);

    const list = await ctx.api('GET', '/api/devices', { token: result.phoneToken });
    assert.equal(list.status, 200);
    const byId = Object.fromEntries(list.body.data.devices.map((d) => [d.id, d]));
    assert.equal(byId[result.pcId].type, 'windows');
    assert.equal(byId[result.pcId].name, 'Desk PC');
    assert.equal(byId[result.pcId].pairingStatus, 'paired');
    assert.equal(byId[result.phoneId].type, 'android');

    // The phone's token is only handed out once.
    const again = await ctx.api('GET', `/api/pairing/claims/${result.claimId}`, { headers: { 'x-claim-secret': result.claimSecret } });
    assert.equal(again.body.data.status, 'confirmed');
    assert.equal(again.body.data.deviceToken, null);
  });

  test('the device registry stores only token hashes, never tokens or codes', async () => {
    ctx = await startTestHub();
    const result = await pairPc(ctx);
    await ctx.services.repository.persist();
    const raw = await fs.readFile(path.join(ctx.dataDir, 'devices.json'), 'utf8');
    assert.ok(!raw.includes(result.pcToken));
    assert.ok(!raw.includes(result.phoneToken));
    assert.match(raw, /"tokenHash": "[a-f0-9]{64}"/);
  });

  test('invalid, malformed and unknown codes are rejected with one generic error', async () => {
    ctx = await startTestHub();
    for (const code of ['nope', 'ABCD-EFGH', '0000-0000', '!!!!!!!!']) {
      const res = await ctx.api('POST', '/api/pairing/claim', { body: { code, deviceName: 'x' } });
      assert.equal(res.status, 400, code);
      assert.equal(res.body.meta.code, 'INVALID_PAIRING_CODE');
    }
  });

  test('codes are single use, even if the PC rejects', async () => {
    ctx = await startTestHub();
    const session = await ctx.api('POST', '/api/pairing/sessions', { body: { deviceName: 'PC', installId: randomInstallId() } });
    const { code, sessionId, sessionSecret } = session.body.data;

    const first = await ctx.api('POST', '/api/pairing/claim', { body: { code, deviceName: 'A' } });
    assert.equal(first.status, 202);
    const second = await ctx.api('POST', '/api/pairing/claim', { body: { code, deviceName: 'B' } });
    assert.equal(second.status, 400);

    const reject = await ctx.api('POST', `/api/pairing/sessions/${sessionId}/confirm`, {
      body: { approve: false },
      headers: { 'x-pairing-secret': sessionSecret },
    });
    assert.equal(reject.body.data.status, 'rejected');
    const third = await ctx.api('POST', '/api/pairing/claim', { body: { code, deviceName: 'C' } });
    assert.equal(third.status, 400);

    const list = ctx.services.deviceService.list();
    assert.equal(list.length, 0, 'nothing registered after a rejection');
  });

  test('accepts lower-case and look-alike characters in typed codes', async () => {
    ctx = await startTestHub();
    const session = await ctx.api('POST', '/api/pairing/sessions', { body: { deviceName: 'PC', installId: randomInstallId() } });
    const typed = session.body.data.displayCode.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'l');
    const res = await ctx.api('POST', '/api/pairing/claim', { body: { code: ` ${typed} `, deviceName: 'Phone' } });
    assert.equal(res.status, 202);
  });

  test('codes expire after PAIRING_CODE_TTL', async () => {
    const now = makeClock();
    ctx = await startTestHub({}, { now });
    const session = await ctx.api('POST', '/api/pairing/sessions', { body: { deviceName: 'PC', installId: randomInstallId() } });
    const { code, sessionId, sessionSecret } = session.body.data;

    now.advance(ctx.config.pairing.codeTtlMs + 1);
    const claim = await ctx.api('POST', '/api/pairing/claim', { body: { code, deviceName: 'Phone' } });
    assert.equal(claim.status, 400);

    const status = await ctx.api('GET', `/api/pairing/sessions/${sessionId}`, { headers: { 'x-pairing-secret': sessionSecret } });
    assert.equal(status.body.data.status, 'expired');
  });

  test('an unconfirmed claim expires and cannot be confirmed later', async () => {
    const now = makeClock();
    ctx = await startTestHub({}, { now });
    const session = await ctx.api('POST', '/api/pairing/sessions', { body: { deviceName: 'PC', installId: randomInstallId() } });
    const { code, sessionId, sessionSecret } = session.body.data;
    const claim = await ctx.api('POST', '/api/pairing/claim', { body: { code, deviceName: 'Phone' } });

    now.advance(ctx.config.pairing.confirmTtlMs + 1);
    const confirm = await ctx.api('POST', `/api/pairing/sessions/${sessionId}/confirm`, {
      body: { approve: true },
      headers: { 'x-pairing-secret': sessionSecret },
    });
    assert.equal(confirm.status, 409);
    const phoneView = await ctx.api('GET', `/api/pairing/claims/${claim.body.data.claimId}`, {
      headers: { 'x-claim-secret': claim.body.data.claimSecret },
    });
    assert.equal(phoneView.body.data.status, 'expired');
    assert.equal(phoneView.body.data.deviceToken, null);
  });

  test('session and claim secrets are required and checked', async () => {
    ctx = await startTestHub();
    const session = await ctx.api('POST', '/api/pairing/sessions', { body: { deviceName: 'PC', installId: randomInstallId() } });
    const { sessionId } = session.body.data;
    const missing = await ctx.api('GET', `/api/pairing/sessions/${sessionId}`);
    assert.equal(missing.status, 401);
    const wrong = await ctx.api('GET', `/api/pairing/sessions/${sessionId}`, { headers: { 'x-pairing-secret': 'x'.repeat(43) } });
    assert.equal(wrong.status, 404);
  });

  test('confirming before any phone claimed is refused', async () => {
    ctx = await startTestHub();
    const session = await ctx.api('POST', '/api/pairing/sessions', { body: { deviceName: 'PC', installId: randomInstallId() } });
    const { sessionId, sessionSecret } = session.body.data;
    const res = await ctx.api('POST', `/api/pairing/sessions/${sessionId}/confirm`, {
      body: { approve: true },
      headers: { 'x-pairing-secret': sessionSecret },
    });
    assert.equal(res.status, 409);
  });

  test('duplicate handling: the same PC Agent re-pairing keeps its device ID and rotates its token', async () => {
    ctx = await startTestHub();
    const installId = randomInstallId();
    const first = await pairPc(ctx, { name: 'Desk PC', installId });
    const second = await pairPc(ctx, { name: 'Desk PC (renamed)', installId, phoneToken: first.phoneToken });

    assert.equal(second.pcId, first.pcId, 'PC device ID is permanent');
    assert.equal(second.phoneId, first.phoneId, 'already-paired phone keeps its ID');
    assert.notEqual(second.pcToken, first.pcToken);

    const devices = ctx.services.deviceService.list();
    assert.equal(devices.length, 2, 'no duplicate records');
    assert.equal(devices.find((d) => d.id === first.pcId).name, 'Desk PC (renamed)');

    const oldToken = await ctx.api('GET', '/api/devices/me', { token: first.pcToken });
    assert.equal(oldToken.status, 401, 'old agent token revoked');
    const newToken = await ctx.api('GET', '/api/devices/me', { token: second.pcToken });
    assert.equal(newToken.status, 200);
  });

  test('a new pairing session from the same agent cancels the previous one', async () => {
    ctx = await startTestHub();
    const installId = randomInstallId();
    const a = await ctx.api('POST', '/api/pairing/sessions', { body: { deviceName: 'PC', installId } });
    await ctx.api('POST', '/api/pairing/sessions', { body: { deviceName: 'PC', installId } });
    const claimOld = await ctx.api('POST', '/api/pairing/claim', { body: { code: a.body.data.code, deviceName: 'P' } });
    assert.equal(claimOld.status, 400);
  });

  test('multiple PCs paired from one phone stay individually identifiable', async () => {
    ctx = await startTestHub();
    const one = await pairPc(ctx, { name: 'Desk PC' });
    const two = await pairPc(ctx, { name: 'Laptop', phoneToken: one.phoneToken });
    const three = await pairPc(ctx, { name: 'Desk PC', phoneToken: one.phoneToken }); // same name, different install

    const ids = new Set([one.pcId, two.pcId, three.pcId]);
    assert.equal(ids.size, 3);
    const list = await ctx.api('GET', '/api/devices', { token: one.phoneToken });
    assert.equal(list.body.data.devices.filter((d) => d.type === 'windows').length, 3);
    assert.equal(list.body.data.devices.filter((d) => d.type === 'android').length, 1);
  });

  test('a PC browser credential cannot claim a phone pairing code', async () => {
    ctx = await startTestHub();
    const paired = await pairPc(ctx);
    const session = await ctx.api('POST', '/api/pairing/sessions', { body: { deviceName: 'PC2', installId: randomInstallId() } });
    const res = await ctx.api('POST', '/api/pairing/claim', { body: { code: session.body.data.code }, token: paired.pcToken });
    assert.equal(res.status, 403);
  });

  test('pairing claims are rate limited per client', async () => {
    ctx = await startTestHub({ rateLimit: { pairingClaimMax: 3, pairingCreateMax: 1000 } });
    const statuses = [];
    for (let i = 0; i < 5; i += 1) {
      statuses.push((await ctx.api('POST', '/api/pairing/claim', { body: { code: 'ZZZZ-ZZZZ', deviceName: 'x' } })).status);
    }
    assert.deepEqual(statuses, [400, 400, 400, 429, 429]);
  });
});
