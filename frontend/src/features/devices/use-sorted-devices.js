import { useMemo } from 'react';

/** PCs first, online before offline, then by name; this device last. */
export function useSortedDevices(devices, selfId) {
  return useMemo(
    () =>
      [...devices].sort((a, b) => {
        if (a.id === selfId) return 1;
        if (b.id === selfId) return -1;
        if (a.type !== b.type) return a.type === 'windows' ? -1 : 1;
        if (a.status !== b.status) return a.status === 'online' ? -1 : 1;
        return a.name.localeCompare(b.name);
      }),
    [devices, selfId],
  );
}
