/** Turns hub + socket state into one honest, user-facing connection summary. */
export function summarizeConnection({ isPaired, hub, socketStatus }) {
  if (hub.status === 'checking' && socketStatus !== 'connected') {
    return { tone: 'checking', label: 'Checking hub…', detail: 'Contacting the Forward hub on this network.' };
  }
  if (isPaired) {
    if (socketStatus === 'connected') return { tone: 'online', label: 'Live', detail: 'Connected to the hub. Device status updates in real time.' };
    if (hub.status === 'unreachable') {
      return { tone: 'danger', label: 'Hub unreachable', detail: 'This browser cannot reach the hub. Check that the hub PC is on and on the same network.' };
    }
    return { tone: 'warn', label: 'Reconnecting', detail: 'The hub answered, but the live connection is re-establishing.' };
  }
  if (hub.status === 'reachable') return { tone: 'warn', label: 'Not paired', detail: 'The hub is reachable. Pair this browser to see devices.' };
  return { tone: 'danger', label: 'Hub unreachable', detail: 'Cannot reach the Forward hub from this browser.' };
}
