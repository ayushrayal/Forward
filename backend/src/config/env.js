import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Loads backend/.env into process.env (if present) using Node's built-in loader.
 * Values already set in the real environment win.
 */
export function loadEnvFile(filePath = path.join(BACKEND_ROOT, '.env')) {
  try {
    process.loadEnvFile(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function readInt(env, key, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`Invalid ${key}: expected an integer between ${min} and ${max}, got "${raw}"`);
  }
  return value;
}

function readBool(env, key, fallback) {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  if (/^(1|true|yes|on)$/i.test(raw)) return true;
  if (/^(0|false|no|off)$/i.test(raw)) return false;
  throw new Error(`Invalid ${key}: expected true/false, got "${raw}"`);
}

function readList(env, key, fallback) {
  const raw = env[key];
  if (raw === undefined) return fallback;
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Builds the immutable backend configuration. `overrides` lets tests inject values
 * without touching process.env.
 */
export function createConfig(env = process.env, overrides = {}) {
  const nodeEnv = env.NODE_ENV || 'development';
  const port = readInt(env, 'PORT', 4000, { min: 0, max: 65535 });
  const frontendPublicPort = readInt(env, 'FRONTEND_PUBLIC_PORT', 5173, { min: 1, max: 65535 });

  const config = {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    version: '0.1.0',
    host: env.HOST || '0.0.0.0',
    port,
    dataDir: path.resolve(BACKEND_ROOT, env.DATA_DIR || './data'),
    hubName: env.HUB_NAME || os.hostname(),
    logLevel: env.LOG_LEVEL || (nodeEnv === 'test' ? 'silent' : 'info'),

    cors: {
      origins: readList(env, 'CORS_ORIGINS', [
        `http://localhost:${frontendPublicPort}`,
        `http://127.0.0.1:${frontendPublicPort}`,
      ]),
      // Allows http://<private-LAN-IP>:<FRONTEND_PUBLIC_PORT|PORT> so a phone can load the
      // dashboard without hardcoding IP addresses. Public origins are always rejected.
      allowPrivateNetworkOrigins: readBool(env, 'CORS_ALLOW_PRIVATE_NETWORK_ORIGINS', true),
    },

    frontend: {
      publicPort: frontendPublicPort,
      publicUrl: env.PUBLIC_FRONTEND_URL || '',
      serveStatic: readBool(env, 'SERVE_FRONTEND', false),
      distDir: path.resolve(BACKEND_ROOT, env.FRONTEND_DIST_DIR || '../frontend/dist'),
    },

    pairing: {
      codeTtlMs: readInt(env, 'PAIRING_CODE_TTL_SECONDS', 300, { min: 10, max: 3600 }) * 1000,
      confirmTtlMs: readInt(env, 'PAIRING_CONFIRM_TTL_SECONDS', 120, { min: 10, max: 900 }) * 1000,
      finishedRetentionMs: 120_000,
      browserTicketTtlMs: 60_000,
    },

    presence: {
      heartbeatIntervalMs: readInt(env, 'HEARTBEAT_INTERVAL_MS', 15_000, { min: 500 }),
      heartbeatTimeoutMs: readInt(env, 'HEARTBEAT_TIMEOUT_MS', 45_000, { min: 1000 }),
      sweepIntervalMs: readInt(env, 'PRESENCE_SWEEP_INTERVAL_MS', 5_000, { min: 100 }),
      lastSeenPersistIntervalMs: 30_000,
    },

    reachability: {
      probeIntervalMs: readInt(env, 'REACHABILITY_PROBE_INTERVAL_MS', 30_000, { min: 1000 }),
      probeTimeoutMs: readInt(env, 'REACHABILITY_PROBE_TIMEOUT_MS', 2_500, { min: 100 }),
      addressStaleMs: readInt(env, 'ADDRESS_STALE_AFTER_MS', 120_000, { min: 1000 }),
    },

    network: {
      // How often the hub re-reads its interfaces to notice Wi-Fi ↔ hotspot switches and new IPs.
      checkIntervalMs: readInt(env, 'NETWORK_CHECK_INTERVAL_MS', 5_000, { min: 500 }),
    },

    mdns: {
      enabled: readBool(env, 'MDNS_ENABLED', true),
      serviceType: 'forward-hub',
    },

    rateLimit: {
      pairingWindowMs: 60_000,
      pairingClaimMax: readInt(env, 'PAIRING_CLAIM_RATE_LIMIT', 10, { min: 1 }),
      pairingCreateMax: readInt(env, 'PAIRING_CREATE_RATE_LIMIT', 20, { min: 1 }),
    },
  };

  return deepMerge(config, overrides);
}

function deepMerge(base, overrides) {
  const result = { ...base };
  for (const [key, value] of Object.entries(overrides)) {
    if (value && typeof value === 'object' && !Array.isArray(value) && typeof base[key] === 'object') {
      result[key] = deepMerge(base[key], value);
    } else {
      result[key] = value;
    }
  }
  return result;
}
