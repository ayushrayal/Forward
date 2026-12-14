/** Turns hub + socket state into one honest, user-facing connection summary. */
export function summarizeConnection({ isPaired, hub, socketStatus, role }) {
  if (hub.status === 'checking' && socketStatus !== 'connected') {
    return { tone: 'checking', label: 'Checking hub…', detail: 'Contacting the Forward hub on this network.' };
  }
  if (isPaired) {
    if (socketStatus === 'connected') return { tone: 'online', label: 'Live', detail: 'Connected to the hub. Device status updates in real time.' };
    if (hub.status === 'unreachable') {
      return {
        tone: 'danger',
        label: 'Hub unreachable',
        detail:
          'This browser cannot reach the hub. If the PC switched networks (e.g. to this phone’s hotspot) its address changed: open the new Dashboard URL shown in the hub terminal or the PC Agent page.',
      };
    }
    return { tone: 'warn', label: 'Reconnecting', detail: 'The hub answered, but the live connection is re-establishing.' };
  }
  if (hub.status === 'reachable' && role === 'pc-signed-out') {
    return { tone: 'warn', label: 'Not signed in', detail: 'The hub is reachable. Open the dashboard from this PC’s Forward agent to sign in as this PC.' };
  }
  if (hub.status === 'reachable') return { tone: 'warn', label: 'Not paired', detail: 'The hub is reachable. Pair this browser to see devices.' };
  return {
    tone: 'danger',
    label: 'Hub unreachable',
    detail: 'Cannot reach the Forward hub from this browser. Check that the PC is on the same network (or this phone’s hotspot) and that you opened its current address.',
  };
}
