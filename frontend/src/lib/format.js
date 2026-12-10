export function shortDeviceId(id) {
  if (!id) return '—';
  const body = id.replace(/^dev_/, '');
  return `${body.slice(0, 4)}…${body.slice(-4)}`;
}

export function deviceTypeLabel(type) {
  return type === 'android' ? 'Android' : type === 'windows' ? 'Windows PC' : 'Unknown';
}

export function relativeTime(iso, now = Date.now()) {
  if (!iso) return 'Never';
  const seconds = Math.round((now - Date.parse(iso)) / 1000);
  if (seconds < 10) return 'Just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} d ago`;
  return new Date(iso).toLocaleDateString();
}

export function absoluteTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function isAndroidBrowser() {
  return /Android/i.test(navigator.userAgent);
}

export function formatPairingInput(raw) {
  const cleaned = raw.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 8);
  return cleaned.length > 4 ? `${cleaned.slice(0, 4)}-${cleaned.slice(4)}` : cleaned;
}

const CONNECTION_LABELS = {
  connected: 'Connected',
  'connected-no-direct-route': 'Hub only',
  offline: 'Unreachable',
  'never-connected': 'Never connected',
};

export function connectionLabel(status) {
  return CONNECTION_LABELS[status] ?? status;
}

export function connectionTone(device) {
  if (device.status !== 'online') return 'offline';
  return device.connectionStatus === 'connected-no-direct-route' ? 'warn' : 'online';
}

/** Clipboard API needs a secure context; plain-HTTP LAN pages fall back to execCommand. */
export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let ok;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}
