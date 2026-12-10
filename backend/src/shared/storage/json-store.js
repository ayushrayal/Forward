import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

const RENAME_RETRIES = 5;

/**
 * Crash-safe JSON file persistence.
 *
 * - Writes go to a temp file in the same directory, are fsync'd, then atomically renamed
 *   over the target, so a crash mid-write never leaves a half-written registry.
 * - The previous good copy is kept as `<file>.bak`.
 * - Writes are serialized through a queue so concurrent saves can't interleave.
 * - On load, a corrupt file is quarantined (`<file>.corrupt-<timestamp>`) and the backup
 *   is used instead; if neither is readable the store starts from the default value and
 *   says so loudly in the log.
 */
export class JsonStore {
  constructor({ filePath, defaultValue, validate = () => true, logger }) {
    this.filePath = filePath;
    this.backupPath = `${filePath}.bak`;
    this.defaultValue = defaultValue;
    this.validate = validate;
    this.logger = logger;
    this.queue = Promise.resolve();
  }

  async load() {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const primary = await this.#readCandidate(this.filePath);
    if (primary.ok) return primary.value;

    if (primary.reason === 'corrupt') {
      const quarantine = `${this.filePath}.corrupt-${Date.now()}`;
      await fs.rename(this.filePath, quarantine).catch(() => {});
      this.logger?.error('Registry file was corrupt; quarantined it and trying the backup', {
        file: path.basename(quarantine),
      });
    }

    const backup = await this.#readCandidate(this.backupPath);
    if (backup.ok) {
      this.logger?.warn('Restored registry from backup copy');
      await this.save(backup.value);
      return backup.value;
    }

    if (primary.reason === 'corrupt') {
      this.logger?.error('No valid backup found; starting with an empty registry');
    }
    return structuredClone(this.defaultValue);
  }

  save(value) {
    const snapshot = JSON.stringify(value, null, 2);
    const run = this.queue.then(() => this.#writeAtomic(snapshot));
    // Keep the queue alive even if one write fails; the caller still sees the error.
    this.queue = run.catch(() => {});
    return run;
  }

  /** Resolves once every queued write has finished. */
  flush() {
    return this.queue;
  }

  async #readCandidate(filePath) {
    let raw;
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return { ok: false, reason: 'missing' };
      throw error;
    }
    try {
      const value = JSON.parse(raw);
      if (!this.validate(value)) return { ok: false, reason: 'corrupt' };
      return { ok: true, value };
    } catch {
      return { ok: false, reason: 'corrupt' };
    }
  }

  async #writeAtomic(snapshot) {
    const dir = path.dirname(this.filePath);
    await fs.mkdir(dir, { recursive: true });
    const tempPath = path.join(dir, `.${path.basename(this.filePath)}.${randomBytes(6).toString('hex')}.tmp`);

    const handle = await fs.open(tempPath, 'w', 0o600);
    try {
      await handle.writeFile(snapshot, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }

    try {
      await fs.copyFile(this.filePath, this.backupPath);
    } catch (error) {
      if (error.code !== 'ENOENT') this.logger?.warn('Could not refresh registry backup', { error });
    }

    // On Windows, antivirus or indexers can briefly lock the target; retry with backoff.
    for (let attempt = 0; ; attempt += 1) {
      try {
        await fs.rename(tempPath, this.filePath);
        return;
      } catch (error) {
        const retryable = ['EPERM', 'EACCES', 'EBUSY'].includes(error.code);
        if (!retryable || attempt >= RENAME_RETRIES) {
          await fs.rm(tempPath, { force: true });
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 25 * 2 ** attempt));
      }
    }
  }
}
