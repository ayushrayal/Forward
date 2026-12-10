import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const DPAPI_SCHEME = 'windows-dpapi';
const LOCAL_KEY_SCHEME = 'aes-256-gcm-local-key';

// The secret travels over stdin, never the command line, so it can't show up in process lists.
const PROTECT_SCRIPT = [
  'Add-Type -AssemblyName System.Security',
  '$s = [Console]::In.ReadToEnd().Trim()',
  '$b = [Text.Encoding]::UTF8.GetBytes($s)',
  "$p = [Security.Cryptography.ProtectedData]::Protect($b, $null, 'CurrentUser')",
  '[Console]::Out.Write([Convert]::ToBase64String($p))',
].join('; ');

const UNPROTECT_SCRIPT = [
  'Add-Type -AssemblyName System.Security',
  '$s = [Console]::In.ReadToEnd().Trim()',
  '$p = [Convert]::FromBase64String($s)',
  "$b = [Security.Cryptography.ProtectedData]::Unprotect($p, $null, 'CurrentUser')",
  '[Console]::Out.Write([Text.Encoding]::UTF8.GetString($b))',
].join('; ');

function runPowerShell(script, input) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('PowerShell DPAPI call timed out'));
    }, 15_000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && stdout) resolve(stdout.trim());
      else reject(new Error(`PowerShell DPAPI call failed (exit ${code}): ${stderr.split('\n')[0]}`));
    });
    child.stdin.end(input);
  });
}

/**
 * Protects the agent's device token at rest.
 *
 * - Windows: DPAPI (CurrentUser scope) via the built-in Windows PowerShell. The blob can
 *   only be decrypted by the same Windows user account on the same machine.
 * - Elsewhere, or if DPAPI fails: AES-256-GCM with a random key kept in a separate
 *   owner-only file. This keeps the token out of plaintext but does NOT protect against
 *   someone who can read this user's files; the agent logs that clearly.
 */
export function createCredentialStore({ dataDir, platform = process.platform, logger, dpapi = runPowerShell }) {
  const keyPath = path.join(dataDir, 'agent.key');
  let warned = false;

  async function localKey() {
    try {
      const key = await fs.readFile(keyPath);
      if (key.length === 32) return key;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const key = randomBytes(32);
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(keyPath, key, { mode: 0o600 });
    return key;
  }

  async function protectLocal(plaintext) {
    if (!warned) {
      warned = true;
      logger?.warn(
        platform === 'win32'
          ? 'Windows DPAPI unavailable; the device token is encrypted with a local key file instead.'
          : 'Not on Windows: the device token is encrypted with a local key file (owner-only permissions).',
      );
    }
    const key = await localKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const data = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
    return { scheme: LOCAL_KEY_SCHEME, data };
  }

  async function unprotectLocal(data) {
    const raw = Buffer.from(data, 'base64');
    const key = await localKey();
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  }

  return {
    async protect(plaintext) {
      if (platform === 'win32') {
        try {
          return { scheme: DPAPI_SCHEME, data: await dpapi(PROTECT_SCRIPT, plaintext) };
        } catch (error) {
          logger?.warn('DPAPI protect failed, falling back to local key encryption', { error });
        }
      }
      return protectLocal(plaintext);
    },

    async unprotect(blob) {
      if (!blob?.scheme || !blob?.data) throw new Error('Missing credential blob');
      if (blob.scheme === DPAPI_SCHEME) return dpapi(UNPROTECT_SCRIPT, blob.data);
      if (blob.scheme === LOCAL_KEY_SCHEME) return unprotectLocal(blob.data);
      throw new Error(`Unknown credential scheme ${blob.scheme}`);
    },

    async clear() {
      await fs.rm(keyPath, { force: true });
    },
  };
}
