import path from 'node:path';
import { JsonStore } from '../../shared/storage/json-store.js';
import { generateId } from '../../shared/utils/crypto.js';

/** Permanent, random hub ID (data/hub.json). Lets PC Agents recognise "their" hub on the LAN. */
export async function loadHubIdentity({ dataDir, logger }) {
  const store = new JsonStore({
    filePath: path.join(dataDir, 'hub.json'),
    defaultValue: null,
    validate: (value) => value && typeof value.hubId === 'string',
    logger,
  });
  let identity = await store.load();
  if (!identity) {
    identity = { hubId: generateId('hub'), createdAt: new Date().toISOString() };
    await store.save(identity);
    logger?.info('Created new hub identity');
  }
  return identity;
}
