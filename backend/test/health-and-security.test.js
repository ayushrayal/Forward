import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import request from 'supertest';
import { startTestHub } from './helpers.js';

describe('health, envelope and request security', () => {
  let ctx;
  before(async () => {
    ctx = await startTestHub();
  });
  after(() => ctx.close());

  test('GET /api/health returns the standard envelope and reveals no device data', async () => {
    const res = await request(ctx.hub.app).get('/api/health').expect(200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.status, 'ok');
    assert.equal(res.body.errors, null);
    assert.ok('meta' in res.body);
    assert.equal(res.body.data.devices, undefined);
  });

  test('unknown API route → 404 envelope', async () => {
    const res = await request(ctx.hub.app).get('/api/nope').expect(404);
    assert.equal(res.body.success, false);
    assert.equal(res.body.meta.code, 'NOT_FOUND');
  });

  test('malformed JSON → 400 INVALID_JSON', async () => {
    const res = await request(ctx.hub.app)
      .post('/api/pairing/claim')
      .set('content-type', 'application/json')
      .send('{"code": ')
      .expect(400);
    assert.equal(res.body.meta.code, 'INVALID_JSON');
  });

  test('validation errors list the offending fields', async () => {
    const res = await request(ctx.hub.app).post('/api/pairing/sessions').send({ deviceName: '', installId: 'x' }).expect(400);
    assert.equal(res.body.meta.code, 'VALIDATION_FAILED');
    const fields = res.body.errors.map((e) => e.field).sort();
    assert.deepEqual(fields, ['deviceName', 'installId']);
  });

  test('CORS: configured and private-LAN dashboard origins are allowed', async () => {
    for (const origin of ['http://localhost:5173', 'http://192.168.43.7:5173', 'http://10.0.0.5:5173']) {
      const res = await request(ctx.hub.app).get('/api/health').set('origin', origin).expect(200);
      assert.equal(res.headers['access-control-allow-origin'], origin);
    }
  });

  test('CORS: public origins and unexpected ports are rejected with 403', async () => {
    for (const origin of ['https://evil.example', 'http://8.8.8.8:5173', 'http://192.168.1.5:8080']) {
      const res = await request(ctx.hub.app).get('/api/health').set('origin', origin).expect(403);
      assert.equal(res.body.meta.code, 'FORBIDDEN');
      assert.equal(res.headers['access-control-allow-origin'], undefined);
    }
  });

  test('device endpoints require authentication', async () => {
    for (const [method, url] of [
      ['get', '/api/devices'],
      ['get', '/api/devices/me'],
      ['post', '/api/devices/heartbeat'],
      ['delete', '/api/devices/dev_AAAAAAAAAAAAAAAAAAAAAA'],
    ]) {
      const res = await request(ctx.hub.app)[method](url).expect(401);
      assert.equal(res.body.meta.code, 'UNAUTHORIZED');
    }
    await request(ctx.hub.app).get('/api/devices').set('authorization', 'Bearer not-a-real-token-but-long-enough').expect(401);
  });

  test('oversized bodies are refused (no uploads in Phase 1)', async () => {
    const res = await request(ctx.hub.app)
      .post('/api/pairing/claim')
      .send({ code: 'ABCD-EFGH', deviceName: 'x'.repeat(40_000) })
      .expect(413);
    assert.equal(res.body.meta.code, 'PAYLOAD_TOO_LARGE');
  });

  test('discovery endpoint identifies the hub', async () => {
    const res = await ctx.api('GET', '/api/discovery');
    assert.equal(res.body.data.service, 'forward-hub');
    assert.match(res.body.data.hubId, /^hub_/);
  });
});
