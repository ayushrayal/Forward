# Forward — Phase 1 Implementation Report

## Completed features

- **Backend**: Express 5 app, Socket.IO server, environment config, CORS + Origin guard, zod validation, centralized error handling with one response envelope, health check, pairing-based registration, device list/details/rename/removal, heartbeats, live online/offline status.
- **Persistence**: crash-safe JSON registry (atomic writes, backup, corruption recovery). No database server.
- **Device identity**: permanent random IDs; name, type (`android`/`windows`), pairing status, last seen, online status, connection status. Re-pairing the same PC keeps its ID.
- **Pairing**: QR code + 8-character code from the PC Agent; codes expire after 5 minutes and work once; a matching 4-digit verification number must be approved on the PC. Tokens are delivered once and stored only as hashes.
- **Discovery**: QR-assisted direct connection for phones; `FORWARD_HUB_URL` → last known URL → mDNS for agents; IP-change reporting; stale address records; direct-route checks verified by HMAC (hub → PC and phone → PC).
- **PC Agent**: terminal QR + y/n prompt, loopback control page, DPAPI-protected credential on Windows, automatic reconnect and rediscovery, re-pairing after removal, "open dashboard on this PC" link.
- **Frontend**: Dashboard, Connected Devices (with filters), Pair New Device, Device Details, Settings, plus `/link` for PC browser sign-in. Mobile-first layout with a bottom tab bar and a desktop sidebar. Loading, empty and error states, toasts, Lucide icons, subtle animations. All data comes live from the hub; there is no placeholder or fake data.

## API (all under `/api`)

Every response uses this envelope: `{ success, message, data, meta, errors }`. Errors carry `meta.code` (e.g. `VALIDATION_FAILED`, `UNAUTHORIZED`, `INVALID_PAIRING_CODE`, `RATE_LIMITED`).

| Method & path | Auth | Purpose |
| --- | --- | --- |
| `GET /health` | — | Liveness: status, version, hub name, uptime. Returns no device data |
| `GET /discovery` | — | Identifies a Forward hub (`service`, `hubId`, `hubName`, `frontendUrls`, `backendUrls`, `primaryInterface`, `networkCheckedAt`) |
| `GET /discovery/whoami` | — | **UI hint only, never authentication:** `{onPc, hubMachine, pcPaired}` for the requesting address (the hub PC itself, or a paired PC Agent's reported LAN address). Returns no names or IDs. Lets a signed-out PC browser get the PC sign-in screen instead of phone pairing |
| `POST /discovery/verify` | — | `{deviceId, challenge}` → hub's HMAC proof that it knows this agent's credential |
| `POST /pairing/sessions` | — (rate limited) | Agent starts pairing: `{deviceName, installId, agentVersion?, network?}` → `sessionId, sessionSecret, code, displayCode, expiresAt, pairingUrls` |
| `GET /pairing/sessions/:sessionId` | `X-Pairing-Secret` | Session status (+ claimant name, verification number, current `frontendUrls` for refreshing the QR code) |
| `POST /pairing/sessions/:sessionId/confirm` | `X-Pairing-Secret` | `{approve}` → on approval: `deviceId`, `deviceToken` (once), `hubId`, `device` |
| `DELETE /pairing/sessions/:sessionId` | `X-Pairing-Secret` | Cancel |
| `POST /pairing/claim` | optional Bearer (rate limited) | Phone submits `{code, deviceName}` → `claimId, claimSecret, verificationCode, pc, expiresAt` |
| `GET /pairing/claims/:claimId` | `X-Claim-Secret` | Phone polls; when confirmed, returns `device` and `deviceToken` (once, only for a newly registered phone) |
| `POST /auth/browser-tickets` | Bearer (agent) | One-time 60 s ticket so the PC's browser can sign in as the PC |
| `POST /auth/browser-session` | — (rate limited) | `{ticket}` → browser credential for that PC (the same device every time; at most 5 browser sessions per PC, oldest revoked) |
| `DELETE /auth/session` | Bearer | Revoke only the calling credential |
| `GET /devices` | Bearer | All devices; `meta: {total, online, offline, currentDeviceId}` |
| `GET /devices/me` | Bearer | Calling device + `credentialKind` |
| `POST /devices/heartbeat` | Bearer | REST heartbeat `{network?}` (for clients without a socket) |
| `GET /devices/:id` | Bearer | One device |
| `PATCH /devices/:id` | Bearer | Rename `{name}` |
| `DELETE /devices/:id` | Bearer | Remove the device and revoke all its credentials |
| `POST /devices/:id/probe` | Bearer | Hub → PC direct LAN check now |
| `POST /devices/:id/direct-route/challenge` | Bearer | Start a browser → PC check (`challenge`, candidate URLs) |
| `POST /devices/:id/direct-route/verify` | Bearer | `{challenge, proof, url, latencyMs}` → `verified` |

**Public device shape**: `id, name, type, pairingStatus, status (online|offline), connectionStatus, statusMessage, lastSeenAt, createdAt, pairedAt, agentVersion, network {addresses[], lanPort, reportedAt, stale}, reachability {state, address?, latencyMs?, reason?, checkedAt?}`. Credentials and install-ID hashes never leave the hub.

### PC Agent local endpoints

| Bind | Route | Purpose |
| --- | --- | --- |
| `0.0.0.0:47101` | `GET /forward/ping?challenge=<32 hex>` | `{service:'forward-agent', paired, proof}`, where `proof` = HMAC(sha256(token), `ping:`+challenge). Everything else returns 404 |
| `127.0.0.1:47100` | `GET /`, `GET /api/state`, `POST /api/pairing/decision`, `POST /api/pairing/restart`, `POST /api/dashboard-link` | Control page. Requires the per-process nonce header and a loopback Host. `dashboard-link` accepts `{returnOrigin}` (from `/?return=`); it is only honoured for loopback or the hub's current dashboard addresses on the dashboard port |

## Socket.IO events

Handshake: `io(url, { auth: { token } })`. Unknown or revoked tokens are refused with `connect_error` `"unauthorized"`.

| Direction | Event | Payload |
| --- | --- | --- |
| server → client | `hub:network` | `{frontendUrls, backendUrls, primaryInterface, networkCheckedAt}`, sent when the hub PC's network/IP changes |
| server → client | `hub:config` | `{hubId, hubName, deviceId, heartbeatIntervalMs, heartbeatTimeoutMs, serverTime}` |
| server → client | `devices:snapshot` | `{devices: Device[]}`, sent on connect |
| server → client | `device:updated` | `Device` (status changes, renames, IP changes, reachability results) |
| server → client | `device:removed` | `{id}` |
| server → client | `session:revoked` | `{reason}`, then the socket is disconnected |
| client → server | `device:heartbeat` | `{network?}` → ack `{ok, serverTime}` |
| client → server | `agent:network` | `{network: {lanPort, addresses[]}}` (agent credential only) → ack `{ok, changed}` |

## Dependencies installed

| App | Runtime | Dev |
| --- | --- | --- |
| root | — | eslint 10, @eslint/js, eslint-plugin-react-hooks 7, eslint-plugin-react-refresh, globals, concurrently 10 |
| backend | express 5.3, socket.io 4.8, zod 4.6, helmet 9, cors 2.8, bonjour-service 1.4 | supertest 7, socket.io-client 4.8 |
| pc-agent | socket.io-client 4.8, bonjour-service 1.4, qrcode 1.5 | — |
| frontend | react 19.3, react-dom 19.3, react-router 8.5, lucide-react 1.89, socket.io-client 4.8 | vite 8.4, @vitejs/plugin-react 6.3, tailwindcss 4.3, @tailwindcss/vite 4.3 |

The root `package.json` overrides `ws` to ^8.23.2 for socket.io-client (GHSA-37g9-w4hg-h9qr). `npm audit` reports 0 vulnerabilities. Environment files are read with Node's built-in `process.loadEnvFile` (no dotenv).

## Automated test results

Last run 2026-12-14 (after the hotspot connectivity fix) in a Linux cloud sandbox, Node 22.23.5:

| Suite | Result |
| --- | --- |
| `npm test -w backend` (node:test, 7 files) | **64/64 passed** |
| `npm test -w pc-agent` (4 files, real agents against a real hub) | **22/22 passed** |
| `npm run lint` | clean |
| `npm run build` | succeeds |
| Browser end-to-end (hub + Vite + 2 agent processes + headless Chromium emulating a Pixel 7 opening the hub's LAN IP, plus a desktop Chromium) | **22/22 checks passed** |

Requested test areas and where they're covered:

| Requirement | Covered by | Status |
| --- | --- | --- |
| Backend health | health-and-security.test.js | ✅ automated |
| Device registration | pairing.test.js (full flow), agent-integration | ✅ automated |
| Duplicate device handling | pairing.test.js (re-pair keeps ID, rotates token, no duplicates) | ✅ automated |
| Device listing | devices-and-presence.test.js | ✅ automated |
| Device heartbeat | REST + socket heartbeat tests | ✅ automated |
| Online/offline transitions | connect/disconnect/timeout tests; E2E stops an agent | ✅ automated |
| Pairing expiration | code TTL + confirmation TTL tests (fake clock) | ✅ automated |
| Invalid pairing codes | invalid/malformed/reused codes, rate limit; E2E UI error | ✅ automated |
| Multiple paired PCs | pairing tests; two real agents; E2E with two agent processes | ✅ automated |
| IP address changes | `agent:network` test (same ID, broadcast); impostor at old IP not trusted; hub follows a Wi-Fi → hotspot switch; agent keeps its connection and device ID; QR code refreshes to the new IP | ✅ automated (simulated interfaces) |
| Stale stored hub URL (the "No Forward hub found" bug) | hotspot-recovery.test.js: agent with a dead stored IP finds the hub on the same PC in < 3 s and replaces the URL; with no hub, every attempt is reported and the stale URL is dropped | ✅ automated |
| Device roles (desktop vs phone) | device-roles.test.js, dashboard-link.test.js, E2E: signed-out desktop gets the PC sign-in screen (no phone form, no Android warning); agent link returns signed in as the PC on localhost and LAN origins; refresh keeps roles; no duplicate PC identity; Android keeps the pairing form; ticket never sent to foreign origins | ✅ automated |
| QR code address | never localhost, never a virtual adapter, default-route interface first | ✅ automated |
| Registry write safety | json-store.test.js (atomic, concurrent, corrupt recovery) | ✅ automated |
| Android-to-PC dashboard connectivity | E2E with emulated Android Chrome over loopback | ⚠️ **Emulated only, not yet tested on a real phone** |
| Phone hotspot connectivity | — | ❌ **Not tested** (needs real hardware) |

The mutation checks were real: removing single-use code burning and breaking disconnect handling each caused the expected test to fail.

## What could not be tested here

- **A real Android phone and a real Windows PC.** The sandbox is Linux with no Wi-Fi, so the E2E used Chromium with a Pixel 7 profile opening the hub's LAN address on the same machine, not over Wi-Fi or a hotspot. The private-LAN origin rule is covered by an automated test.
- **Windows DPAPI.** The PowerShell DPAPI path is implemented and unit-tested with a mock. It has not run on Windows. If it fails, the agent falls back to the AES local-key scheme and logs a warning.
- **mDNS on a real LAN.** Advertising and browsing start without errors, but the multicast round trip wasn't exercised. Tests inject the mDNS result.
- **Windows Firewall** behaviour and **hotspot client isolation.**

## Known limitations

1. **Plain HTTP on the LAN.** Tokens travel unencrypted on the local network, so someone sniffing the same Wi-Fi could capture one. Use trusted networks only. HTTPS with a locally trusted certificate is planned. Because the page isn't a secure context, the in-page QR scanner, `crypto.subtle` and the async Clipboard API are unavailable; Forward uses the phone's camera app and fallbacks instead.
2. **The phone's token is in localStorage.** It's revocable and per-browser, but any script on that origin could read it.
3. **The hub must be running for anything to work.** The phone talks to the hub, not directly to agents (except for the direct-route test). If the hub PC is off, other PCs show as unreachable.
4. **Phones are online only while Forward is open.** Android throttles background tabs, so the phone goes offline about 45 s after leaving the tab.
5. **Hotspot client isolation** can stop secondary PCs from reaching the hub. It's reported, not worked around.
6. **The phone's login is tied to the hub's address.** When the hub laptop's IP changes, the phone must open the new URL (scan the refreshed QR code) and pair once more there, because the browser keeps its credential per `http://IP:port`. PCs keep their device IDs and never re-pair.
7. **Pairing sessions are in memory.** A hub restart cancels pairing in progress. Paired devices are unaffected.
8. Rate limiting is in-memory and per IP.
9. **Real Android hotspot not yet tested on physical devices.** Every hotspot and network-change scenario above ran with simulated network interfaces.

## Remaining work for Phase 2

- File transfer: chunked upload and download, accept/reject transfer requests, progress, resumability, size limits and safe target paths on the PC.
- Transfer history.
- Using the **selected device** as the transfer target (selection already exists).
- Direct phone → agent data path where the direct-route check passes, falling back to relaying through the hub.
- HTTPS on the LAN (local CA or self-signed with pinning) to unlock secure-context browser APIs and encrypt tokens in transit.
- Optional: run the hub on every PC (multi-hub) for hotspots with client isolation, and an installable PWA or Windows service for the agent.
