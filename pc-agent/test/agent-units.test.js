import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { rankFrontendUrls } from '../src/discovery/hub-discovery.js';
import { AgentStateStore } from '../src/identity/agent-state.js';
import { createCredentialStore } from '../src/identity/credential-store.js';
import { listLanAddresses } from '../src/utils/network.js';

describe('agent units', () => {
  let dir;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forward-agent-unit-'));
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  test('credential store (local-key scheme) round-trips and never writes the token in plaintext', async () => {
    const store = createCredentialStore({ dataDir: dir, platform: 'linux' });
    const token = 'tok_'.padEnd(43, 'z');
    const blob = await store.protect(token);
    assert.equal(blob.scheme, 'aes-256-gcm-local-key');
    assert.ok(!JSON.stringify(blob).includes(token));
    assert.equal(await store.unprotect(blob), token);
    const keyStat = await fs.stat(path.join(dir, 'agent.key'));
    if (process.platform !== 'win32') assert.equal(keyStat.mode & 0o077, 0, 'key file is owner-only');
  });

  test('credential store detects tampering', async () => {
    const store = createCredentialStore({ dataDir: dir, platform: 'linux' });
    const blob = await store.protect('secret-token-value-xxxxxxxxxxxxxxxxxxxxx');
    const raw = Buffer.from(blob.data, 'base64');
    raw[raw.length - 1] ^= 0xff;
    await assert.rejects(store.unprotect({ ...blob, data: raw.toString('base64') }));
  });

  test('on Windows the token goes through DPAPI, passed via stdin (mocked here)', async () => {
    const calls = [];
    const dpapi = async (script, input) => {
      calls.push({ script, input });
      return script.includes('::Protect(') ? Buffer.from(`dpapi:${input}`).toString('base64') : Buffer.from(input, 'base64').toString().slice(6);
    };
    const store = createCredentialStore({ dataDir: dir, platform: 'win32', dpapi });
    const blob = await store.protect('my-token');
    assert.equal(blob.scheme, 'windows-dpapi');
    assert.ok(!calls[0].script.includes('my-token'), 'secret is not on the command line');
    assert.equal(await store.unprotect(blob), 'my-token');
  });

  test('if DPAPI fails, the store falls back to local-key encryption instead of plaintext', async () => {
    const store = createCredentialStore({ dataDir: dir, platform: 'win32', dpapi: async () => Promise.reject(new Error('no powershell')) });
    const blob = await store.protect('fallback-token');
    assert.equal(blob.scheme, 'aes-256-gcm-local-key');
    assert.equal(await store.unprotect(blob), 'fallback-token');
  });

  test('install ID is generated once and stays stable across restarts', async () => {
    const first = await new AgentStateStore({ dataDir: dir }).load();
    const second = await new AgentStateStore({ dataDir: dir }).load();
    assert.equal(first.installId, second.installId);
    assert.match(first.installId, /^[A-Za-z0-9_-]{24}$/);
  });

  test('LAN address ranking prefers real Wi-Fi/Ethernet over virtual adapters and skips link-local', () => {
    const fake = {
      'vEthernet (WSL)': [{ family: 'IPv4', address: '172.22.48.1', internal: false }],
      'Wi-Fi': [{ family: 'IPv4', address: '192.168.43.20', internal: false }],
      Ethernet: [{ family: 'IPv4', address: '169.254.10.2', internal: false }],
      'Loopback Pseudo-Interface 1': [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
      'VirtualBox Host-Only Network': [{ family: 'IPv4', address: '192.168.56.1', internal: false }],
    };
    const ranked = listLanAddresses(fake);
    assert.equal(ranked[0].address, '192.168.43.20');
    assert.ok(!ranked.some((r) => r.address.startsWith('169.254.') || r.address === '127.0.0.1'));
    assert.ok(ranked.find((r) => r.address === '172.22.48.1').virtual);
  });

  test('pairing URLs put the address the agent reached the hub on first', () => {
    const urls = ['http://10.0.0.5:5173', 'http://192.168.43.10:5173'];
    assert.deepEqual(rankFrontendUrls(urls, 'http://192.168.43.10:4000'), ['http://192.168.43.10:5173', 'http://10.0.0.5:5173']);
    assert.deepEqual(rankFrontendUrls(urls, 'http://127.0.0.1:4000'), urls);
  });
});
