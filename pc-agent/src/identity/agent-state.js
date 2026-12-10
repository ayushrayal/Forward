import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const STATE_VERSION = 1;

/**
 * Persistent agent state (agent-state.json in the agent data dir):
 *  - installId: random, permanent per installation. Lets the hub keep the same device ID
 *    when this PC re-pairs, even if its IP or name changes.
 *  - hub: last hub that worked (URL + pinned hub ID).
 *  - device: this PC's device ID once paired.
 *  - credential: the device token, encrypted by the credential store (never plaintext).
 */
export class AgentStateStore {
  constructor({ dataDir, logger }) {
    this.filePath = path.join(dataDir, 'agent-state.json');
    this.logger = logger;
    this.state = null;
  }

  async load() {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    try {
      const parsed = JSON.parse(await fs.readFile(this.filePath, 'utf8'));
      if (parsed?.version === STATE_VERSION && typeof parsed.installId === 'string') {
        this.state = parsed;
        return this.state;
      }
      this.logger?.warn('Agent state file had an unexpected format; starting fresh');
    } catch (error) {
      if (error.code !== 'ENOENT') this.logger?.warn('Agent state file unreadable; starting fresh', { error });
    }
    this.state = {
      version: STATE_VERSION,
      installId: randomBytes(18).toString('base64url'),
      hub: null,
      device: null,
      credential: null,
    };
    await this.save();
    return this.state;
  }

  get() {
    return this.state;
  }

  async update(patch) {
    this.state = { ...this.state, ...patch };
    await this.save();
    return this.state;
  }

  async clearPairing() {
    await this.update({ device: null, credential: null });
  }

  async save() {
    const temp = `${this.filePath}.${randomBytes(4).toString('hex')}.tmp`;
    await fs.writeFile(temp, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    await fs.rename(temp, this.filePath);
  }
}
