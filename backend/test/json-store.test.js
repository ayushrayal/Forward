import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { JsonStore } from '../src/shared/storage/json-store.js';

const validate = (v) => v && v.version === 1 && Array.isArray(v.devices);

describe('JsonStore (safe registry writes)', () => {
  let dir;
  let file;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forward-store-'));
    file = path.join(dir, 'devices.json');
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  const store = () => new JsonStore({ filePath: file, defaultValue: { version: 1, devices: [] }, validate });

  test('starts from the default when no file exists', async () => {
    assert.deepEqual(await store().load(), { version: 1, devices: [] });
  });

  test('round-trips data and keeps a backup of the previous version', async () => {
    const s = store();
    await s.save({ version: 1, devices: [{ id: 'a' }] });
    await s.save({ version: 1, devices: [{ id: 'b' }] });
    assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')).devices, [{ id: 'b' }]);
    assert.deepEqual(JSON.parse(await fs.readFile(`${file}.bak`, 'utf8')).devices, [{ id: 'a' }]);
    const leftovers = (await fs.readdir(dir)).filter((n) => n.endsWith('.tmp'));
    assert.deepEqual(leftovers, [], 'no temp files left behind');
  });

  test('concurrent saves are serialized; the last one wins and the file is always valid JSON', async () => {
    const s = store();
    await Promise.all(Array.from({ length: 25 }, (_, i) => s.save({ version: 1, devices: [{ id: `d${i}` }] })));
    const final = JSON.parse(await fs.readFile(file, 'utf8'));
    assert.deepEqual(final.devices, [{ id: 'd24' }]);
  });

  test('a corrupt (half-written) registry is quarantined and restored from backup', async () => {
    const s = store();
    await s.save({ version: 1, devices: [{ id: 'good' }] });
    await s.save({ version: 1, devices: [{ id: 'good' }, { id: 'newer' }] });
    await fs.writeFile(file, '{"version":1,"devices":[{"id":"tru'); // simulated torn write

    const loaded = await store().load();
    assert.deepEqual(loaded.devices, [{ id: 'good' }]);
    const names = await fs.readdir(dir);
    assert.ok(names.some((n) => n.startsWith('devices.json.corrupt-')), 'corrupt copy kept for inspection');
    assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')).devices, [{ id: 'good' }], 'main file repaired');
  });

  test('structurally invalid JSON is treated as corrupt', async () => {
    await fs.writeFile(file, JSON.stringify({ version: 99, devices: 'nope' }));
    const loaded = await store().load();
    assert.deepEqual(loaded, { version: 1, devices: [] });
  });
});
