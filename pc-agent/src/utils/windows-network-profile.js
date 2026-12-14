// Kept in sync with backend/src/shared/utils/windows-network-profile.js (no shared package in Phase 1).
import { execFile } from 'node:child_process';

/**
 * Windows only: reads each connected network's firewall profile (Public / Private / DomainAuthenticated)
 * with the built-in Get-NetConnectionProfile cmdlet (no admin rights needed).
 * A phone hotspot joined for the first time is usually "Public", and then the firewall blocks
 * the phone even when the Private-profile rules from the README exist. Resolves [] elsewhere or on error.
 */
export function readWindowsNetworkProfiles({ platform = process.platform, run = execFile, timeoutMs = 8000 } = {}) {
  if (platform !== 'win32') return Promise.resolve([]);
  const script =
    'Get-NetConnectionProfile | Select-Object InterfaceAlias, Name, @{n="Category";e={[string]$_.NetworkCategory}} | ConvertTo-Json -Compress';
  return new Promise((resolve) => {
    run(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: timeoutMs },
      (error, stdout) => {
        if (error || !stdout?.trim()) return resolve([]);
        try {
          const parsed = JSON.parse(stdout);
          const list = Array.isArray(parsed) ? parsed : [parsed];
          resolve(
            list.map((p) => ({ interface: String(p.InterfaceAlias ?? ''), network: String(p.Name ?? ''), category: String(p.Category ?? '') })),
          );
        } catch {
          resolve([]);
        }
      },
    );
  });
}

/** Returns human-readable warnings for usable interfaces whose network is Public. */
export function publicProfileWarnings(profiles, usableCandidates) {
  const usableNames = new Set(usableCandidates.map((c) => c.interface));
  return profiles
    .filter((p) => /public/i.test(p.category) && usableNames.has(p.interface))
    .map(
      (p) =>
        `Network "${p.network}" on ${p.interface} is set to PUBLIC in Windows. Windows Firewall will block the phone. ` +
        'Fix: Settings → Network & internet → Wi-Fi → (this network) → Network profile type → Private.',
    );
}
