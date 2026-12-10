const IDENTITY_KEY = 'forward.identity.v1';
const SELECTED_KEY = 'forward.selectedDevice.v1';

// Note: this page is served over plain HTTP on the LAN in Phase 1, where WebCrypto key
// storage is unavailable, so the browser's device token lives in localStorage. It is a
// revocable, per-browser credential; removing the device on the hub invalidates it.

function read(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable (private mode, quota); the session then lasts for this tab only.
  }
}

export function loadIdentity() {
  try {
    const parsed = JSON.parse(read(IDENTITY_KEY) ?? 'null');
    return parsed && typeof parsed.token === 'string' && typeof parsed.deviceId === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export function saveIdentity(identity) {
  write(IDENTITY_KEY, identity ? JSON.stringify(identity) : null);
}

export function loadSelectedDeviceId() {
  return read(SELECTED_KEY);
}

export function saveSelectedDeviceId(id) {
  write(SELECTED_KEY, id ?? null);
}
