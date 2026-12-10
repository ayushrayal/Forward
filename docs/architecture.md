# Forward — Architecture (Phase 1)

## Components

| Component | Runs on | Responsibility |
| --- | --- | --- |
| **Hub** (`backend/`) | One Windows PC (the "hub PC") | Device registry, pairing sessions, authentication, presence, reachability checks, mDNS advertisement, REST API + Socket.IO |
| **Dashboard** (`frontend/`) | Served by Vite on the hub PC; opened in Android Chrome and PC browsers | Pairing UI, live device list, device details, settings |
| **PC Agent** (`pc-agent/`) | Every Windows PC | Finds the hub, pairs the PC, keeps a Socket.IO connection with heartbeats, reports LAN addresses, answers `/forward/ping` |

There is no cloud component and no database server. State lives in the hub's `backend/data/` (JSON) and in each agent's data dir.

```
             ┌──────────────── hub PC ────────────────┐
 Android ──▶ │ Vite :5173 ──/api,/socket.io──▶ Hub :4000 │ ◀── Socket.IO ── PC Agent (other PCs)
 Chrome      │                                  ▲        │
             │                       PC Agent ──┘        │
             └────────────────────────────────────────────┘
   Android ── optional direct check ──▶ any PC's agent :47101/forward/ping ◀── hub probe
```

### Why a hub?

A mobile browser can't run a server, can't do mDNS, and can't open raw sockets. So it needs one well-known HTTP endpoint. The hub is that endpoint. Putting it on a PC means the phone only has to reach **one** address (the hub PC), and it can usually do that even on its own hotspot, where the phone is the gateway.

## Folder layout (feature-based)

```
backend/src/
  config/env.js                 environment → typed config
  hub.js                        wires services (used by server.js and tests)
  app.js                        Express app: security middleware, routers, errors
  server.js                     process entry, graceful shutdown
  features/
    devices/   device.repository · device.service · presence.service · reachability.service
               device.schemas · device.controller · device.routes
    pairing/   pairing.service · pairing.schemas · pairing.controller · pairing.routes
    auth/      browser-session.service · auth.routes            (PC browser sign-in)
    discovery/ hub-identity · discovery.routes · mdns-advertiser
    health/    health.routes
    realtime/  socket-server                                    (Socket.IO events)
  shared/
    errors/ http/ middleware/ storage/ utils/

pc-agent/src/
  index.js · agent.js           entry + main loop (discover → pair → verify → connect)
  config/ discovery/ hub/ identity/ local-server/ pairing/ terminal/ utils/

frontend/src/
  app.jsx · main.jsx · index.css
  components/  layout/ ui/ feedback/
  features/    session/ dashboard/ devices/ pairing/ settings/
  lib/         api-client · device-storage · format
  hooks/
```

## Identity and trust

- **Device ID**: `dev_` + 128 random bits (base64url). It's assigned once by the hub and never derived from IP, MAC or hostname, so IP changes never change it.
- **PC install ID**: a random value each PC Agent generates on first run. The hub stores only its hash. When the same agent pairs again, the hub recognises it and keeps the PC's device ID: no duplicate records, and the token is rotated.
- **Credentials**: 256-bit bearer tokens. Each device has a list of credentials:
  - `agent`: the PC Agent's token. Only it counts toward a PC's presence, and pairing again replaces it.
  - `browser`: the phone's token, or a PC browser's token obtained through a one-time ticket from the agent.
  The hub stores `sha256(token)` only. Removing a device deletes all its credentials and disconnects its sockets right away.
- **Hub identity**: `hub_…` stored in `data/hub.json`. Once paired, an agent pins it and ignores other hubs.
- **Mutual checks without TLS**: before sending its token, the agent asks the hub to prove it knows the token hash: `HMAC(sha256(token), "hub:"+challenge)`. Reachability probes ask the agent to prove it holds the token: `HMAC(sha256(token), "ping:"+challenge)`. Neither side ever sends the token in these checks.

## Pairing protocol

```
PC Agent                      Hub                          Phone
   │ POST /pairing/sessions ──▶ code(8) + sessionSecret
   │ show QR(url?code=…)                                    │
   │                            ◀── POST /pairing/claim {code}
   │                             code burned; claimSecret + 4-digit verification
   │ GET /sessions/:id ───────▶ awaiting_confirmation (+ phone name, number)
   │ user compares numbers, approves
   │ POST /sessions/:id/confirm ▶ register PC (+phone); issue tokens
   │ ◀── agent token (once)                                 │
   │                            ◀── GET /pairing/claims/:id (claimSecret)
   │                             phone token (once) ───────▶ stored in localStorage
```

- Codes come from a 32-symbol alphabet without look-alike characters (40 bits). They expire after 5 minutes and work once; a code is burned as soon as it's claimed, even if the PC then rejects. Claims are rate-limited to 10 per minute per IP. Each step returns the same generic error, so an attacker learns nothing about which codes exist.
- After a claim, the PC has 2 minutes to confirm. Nothing is registered before confirmation.
- Sessions live only in memory. A hub restart cancels any pairing in progress.

## Presence

- Clients connect to Socket.IO with `auth: { token }`. The hub sends `hub:config` with the heartbeat interval (15 s by default), and clients send `device:heartbeat`.
- A device is **online** when its last heartbeat is within the timeout (45 s by default) **and** it hasn't disconnected since. Disconnects mark it offline immediately. A sweeper times out silent devices every 5 s.
- `lastSeenAt` is persisted with coalesced writes, at most every 30 s per change burst, plus on every offline transition.
- Every change is pushed as `device:updated` to all paired sockets. Dashboards never poll for device status.

## Discovery

| Method | Used by | Notes |
| --- | --- | --- |
| QR code / typed code | Phone → hub | The QR holds `http://<hub LAN IP>:5173/pair?code=…`. Hub IPs are read from the OS on every request, never hardcoded; virtual adapters (WSL, Hyper-V, VirtualBox, VPN) are filtered out. |
| `FORWARD_HUB_URL` | Agent → hub | Explicit setting, always tried first. Needed when multicast is blocked. |
| Last known hub URL | Agent → hub | Survives restarts. |
| mDNS `_forward-hub._tcp` | Agent → hub | Best effort; often blocked on Android hotspots. |
| Agent LAN endpoint | Hub/phone → agent | `GET :47101/forward/ping?challenge=` → HMAC proof. Confirms the PC answering at an address is really that PC. |

**IP changes.** The agent rereads its interfaces every 10 s and sends `agent:network` when they change. The hub updates the record (same device ID), clears the old reachability result and probes again. If the hub itself disappears for 30 s (e.g. the hub PC got a new IP), the agent runs discovery again. Address records are flagged `stale` once the agent has been offline for longer than `ADDRESS_STALE_AFTER_MS`.

## Connection states shown to the user

| `connectionStatus` | Meaning |
| --- | --- |
| `connected` | Agent/phone is online. For PCs, the direct LAN route is verified or hasn't been checked yet |
| `connected-no-direct-route` | PC Agent is connected to the hub, but its LAN address did not answer a direct probe (firewall or client isolation) |
| `offline` | Registered but not reachable now |
| `never-connected` | Registered, has never connected |

## Persistence and write safety

`backend/data/devices.json` is written by `JsonStore`:

1. Writes are serialized through a queue.
2. Each write goes to a temp file in the same directory, `fsync`, then the current file is copied to `.bak`, then an atomic `rename`. On Windows the rename is retried if antivirus briefly holds a lock.
3. On load, a file that fails to parse or validate is quarantined as `devices.json.corrupt-<ts>`, and the `.bak` copy is restored.

## Security boundaries

- The backend has no filesystem endpoints, and JSON bodies are capped at 16 KB. Socket messages are capped at 64 KB.
- The PC Agent exposes exactly one LAN route (`/forward/ping`, no secrets). Its control page binds to `127.0.0.1`, checks the `Host` header (against DNS rebinding) and requires a per-process nonce on every API call (against CSRF).
- Helmet headers; CORS and an Origin guard on both REST and Socket.IO.
- The logger redacts keys matching token, secret, code, ticket, proof, challenge and hash.
- Traffic is plain HTTP on the LAN in Phase 1 (see Known limitations in the implementation doc).
