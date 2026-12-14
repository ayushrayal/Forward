import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const AGENT_VERSION = '0.1.0';
const AGENT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function loadEnvFile(filePath = path.join(AGENT_ROOT, '.env')) {
  try {
    process.loadEnvFile(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function defaultDataDir() {
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'Forward', 'agent');
  }
  return path.join(os.homedir(), '.config', 'forward-agent');
}

function readInt(env, key, fallback) {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid ${key}: "${raw}"`);
  return value;
}

function normalizeHubUrl(raw) {
  if (!raw) return '';
  const url = new URL(raw);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('FORWARD_HUB_URL must be http(s)');
  return url.origin;
}

export function createAgentConfig(env = process.env, overrides = {}) {
  return {
    version: AGENT_VERSION,
    hubUrl: normalizeHubUrl(env.FORWARD_HUB_URL),
    deviceName: (env.AGENT_DEVICE_NAME || os.hostname()).slice(0, 60),
    dataDir: path.resolve(AGENT_ROOT, env.AGENT_DATA_DIR || defaultDataDir()),
    uiPort: readInt(env, 'AGENT_UI_PORT', 47100),
    lanPort: readInt(env, 'AGENT_LAN_PORT', 47101),
    lanHost: env.AGENT_LAN_HOST || '0.0.0.0',
    discoveryTimeoutMs: readInt(env, 'AGENT_DISCOVERY_TIMEOUT_MS', 4000),
    // Port of a hub running on this same PC (checked on 127.0.0.1, so it survives IP changes).
    localHubPort: readInt(env, 'AGENT_LOCAL_HUB_PORT', 4000),
    // Last-resort discovery: probe this PC's /24 subnet for a hub on localHubPort (for hotspots that block mDNS).
    subnetScan: !/^(0|false|no|off)$/i.test(env.AGENT_SUBNET_SCAN ?? 'true'),
    subnetScanTimeoutMs: readInt(env, 'AGENT_SUBNET_SCAN_TIMEOUT_MS', 700),
    networkCheckIntervalMs: readInt(env, 'AGENT_NETWORK_CHECK_INTERVAL_MS', 5_000),
    pairingPollIntervalMs: readInt(env, 'AGENT_PAIRING_POLL_INTERVAL_MS', 1500),
    rediscoverAfterMs: readInt(env, 'AGENT_REDISCOVER_AFTER_MS', 15_000),
    logLevel: env.LOG_LEVEL || 'info',
    interactive: env.AGENT_NON_INTERACTIVE ? false : Boolean(process.stdin.isTTY),
    ...overrides,
  };
}
