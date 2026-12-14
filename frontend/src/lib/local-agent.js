// The PC Agent's control page always listens on this PC's loopback address (never the LAN).
const AGENT_UI_PORT = Number(import.meta.env.VITE_AGENT_UI_PORT || 47100);

/**
 * Link to this PC's agent page, carrying the dashboard origin the browser is on so the agent can
 * send the one-time sign-in link back to the same origin (localhost and LAN IPs are separate
 * origins with separate sign-ins). The agent validates the origin before issuing anything.
 */
export function agentPageUrl(returnOrigin = window.location.origin) {
  return `http://127.0.0.1:${AGENT_UI_PORT}/?return=${encodeURIComponent(returnOrigin)}`;
}
