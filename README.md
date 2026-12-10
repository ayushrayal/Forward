# Forward

Private, single-user, device-to-device file transfer between Android phones (browser) and Windows PCs (browser + PC Agent).

**This is Phase 1: foundation & device connection.** It covers pairing, permanent device identity, local-network discovery and live online/offline status. File transfer is **not** implemented yet (Phase 2).

```
forward/
├── backend/    Hub: Express + Socket.IO API, device registry (JSON), pairing, presence, mDNS
├── frontend/   Dashboard: React + Vite + Tailwind (opened on the phone and on PCs)
├── pc-agent/   Runs on each Windows PC: pairs it, keeps it online, answers LAN reachability checks
└── docs/       architecture.md, phase-1-implementation.md
```

## How it fits together

One Windows PC is the **hub PC**: it runs the backend and the Vite dev server. Every PC (including the hub PC) runs the **PC Agent**. The Android phone opens the dashboard in its browser at `http://<hub PC LAN IP>:5173`.

```
Android browser ──HTTP/WebSocket──▶ Vite :5173 ──proxy──▶ Hub :4000 ◀──Socket.IO── PC Agent(s)
       │                                                     │
       └────────── optional direct check ──────▶ Agent LAN endpoint :47101 ◀── hub probe
```

## Requirements

- **Node.js 22.22 or newer** (22 LTS). Check with `node -v`.
- npm 10+, Git.
- Windows 10/11 PCs and an Android phone with Chrome, all on the same network (same Wi-Fi, or PCs connected to the phone's hotspot).

## Setup (hub PC)

```powershell
git clone <your repo> forward
cd forward
npm install
copy backend\.env.example backend\.env
copy pc-agent\.env.example pc-agent\.env
```

The defaults work as they are. Change values only when you need to (see the comments in each `.env.example`).

## Running

Open two terminals on the **hub PC**:

```powershell
# Terminal 1: hub (backend) + dashboard (Vite, with HMR)
npm run dev

# Terminal 2: this PC's agent
npm run agent
```

The hub prints the dashboard URLs phones can use, for example:

```
Dashboard URLs for phones on this network: http://192.168.43.10:5173
```

On **every other PC**: install Node.js, copy the project, run `npm install`, then start only the agent:

```powershell
npm run agent
```

The agent finds the hub with mDNS. If that fails (common on phone hotspots), set the hub address in `pc-agent\.env`:

```
FORWARD_HUB_URL=http://192.168.43.10:4000
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Hub (`node --watch`) + Vite dev server together |
| `npm run dev:backend` / `npm run dev:frontend` | Run one of them |
| `npm run agent` | Start the PC Agent |
| `npm run agent:reset` | Make this PC forget its pairing |
| `npm test` | Backend + agent automated tests |
| `npm run lint` | ESLint over all three apps |
| `npm run build` | Production build of the dashboard |
| `npm run check` | lint + test + build |
| `npm start` | Hub only, production style (use `SERVE_FRONTEND=true` after `npm run build` for single-port mode on :4000) |

### Local URLs

| What | URL |
| --- | --- |
| Dashboard (on the hub PC) | http://localhost:5173 |
| Dashboard (from the phone) | http://<hub PC LAN IP>:5173 |
| Hub API | http://<hub PC>:4000/api (health: `/api/health`) |
| Agent page (that PC only) | http://127.0.0.1:47100 |
| Agent LAN check | http://<PC IP>:47101/forward/ping |

## Pairing Android with a Windows PC

1. Start the agent on the PC (`npm run agent`). It prints a **QR code** and an **8-character code** like `K5G7-X51H`, valid for 5 minutes and usable once. The same code is shown at http://127.0.0.1:47100.
2. On the phone, **scan the QR code with the camera app** (or Google Lens). It opens Forward with the code filled in. You can also open `http://<hub IP>:5173`, tap **Pair**, and type the code.
3. Name the phone and tap **Pair**. The phone shows a **4-digit number**.
4. The PC asks *"Allow 'Pixel 8' to pair?"* and shows the same number, in the terminal and on the agent page. Check that the numbers match, then type `y` or click **Allow**.
5. The phone shows **Paired**, and the PC appears on the dashboard with its live status.

To add more PCs, run the agent on each one and repeat. The phone keeps its identity, so every PC appears as a separate, selectable device.

To use the dashboard **on a PC**, open http://127.0.0.1:47100 and click **Open Forward dashboard on this PC**. This signs that browser in as the PC with a one-time link, so no second pairing is needed.

## Windows Firewall

The first time Node.js listens on the network, Windows asks whether to allow it. **Allow it on Private networks only.** If you missed the prompt, run these in an **Administrator** PowerShell:

```powershell
# Hub PC: dashboard + hub
New-NetFirewallRule -DisplayName "Forward dashboard (5173)" -Direction Inbound -Protocol TCP -LocalPort 5173 -Action Allow -Profile Private
New-NetFirewallRule -DisplayName "Forward hub (4000)"       -Direction Inbound -Protocol TCP -LocalPort 4000 -Action Allow -Profile Private
# Every PC: agent LAN reachability check
New-NetFirewallRule -DisplayName "Forward agent (47101)"    -Direction Inbound -Protocol TCP -LocalPort 47101 -Action Allow -Profile Private
# mDNS discovery (optional; Windows usually allows it already)
New-NetFirewallRule -DisplayName "Forward mDNS (5353)"      -Direction Inbound -Protocol UDP -LocalPort 5353 -Action Allow -Profile Private
```

Then make sure the network itself is set to **Private**: *Settings → Network & internet → Wi-Fi → (your network or the phone hotspot) → Network profile type → Private*. A hotspot joined for the first time is usually marked **Public**, and these rules won't apply to it.

Never open these ports on the Public profile or forward them on a router. The PC Agent page (47100) only listens on 127.0.0.1.

## Android testing

1. Connect the phone and the hub PC to the same network.
2. On the phone, open Chrome at the URL the hub printed (`http://192.168.x.x:5173`). The header pill should say **Not paired** (hub reachable). **Hub unreachable** means a firewall or network problem; see Troubleshooting.
3. Pair as described above.
4. Check: the dashboard shows the PC as **Online**, and the counts are correct. Stop the agent with Ctrl+C: the card changes to **Offline / Registered but not reachable** within a second. Restart it: it comes back online with the same device ID.
5. Open the PC's details → **Test from this browser**. This checks whether the phone can reach that PC directly, which file transfers will need in Phase 2.

## Phone hotspot testing

1. Turn on the hotspot on the Android phone. Connect the hub PC (and any other PCs) to it.
2. On each PC, set the hotspot network to **Private** (see Windows Firewall above).
3. Run `ipconfig` on the hub PC and note its IPv4 address on the Wi-Fi adapter (often `192.168.43.x` or `10.x.x.x`; Android picks the range).
4. On the phone, open `http://<that IP>:5173`. The phone is the gateway, so phone→PC traffic normally works.
5. Other PCs: if mDNS doesn't find the hub, set `FORWARD_HUB_URL=http://<hub IP>:4000` in their `pc-agent\.env`.
6. PC↔PC traffic can be blocked by the hotspot's client isolation, depending on the phone model. In that case a second PC's agent shows **Hub not found**, even though the phone reaches both PCs. Forward reports this instead of hiding it. The workaround is to run a hub on each PC (each pairs separately) or use a regular Wi-Fi router.
7. On each PC's details page, use **Check from hub** and **Test from this browser** to see which routes actually work on your hotspot.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Phone shows *Hub unreachable* / page won't load | Firewall rules + network set to **Private**; check you used the hub PC's current IP (`ipconfig`). |
| Agent says *No Forward hub found* | Hub running? Set `FORWARD_HUB_URL` in `pc-agent\.env`. |
| *Hub only* / *not answering a direct check* | Allow TCP 47101 (Private) on that PC; hotspot may isolate clients. |
| Phone goes *Offline* when you switch apps | Expected: Android pauses background tabs. It comes back as soon as Forward is in front again. |
| Pairing code rejected | Codes expire after 5 minutes and work once. The agent creates a new one automatically. |
| Start over on a PC | `npm run agent:reset`, then `npm run agent`. |

## Security summary

- Devices are trusted only after pairing: a short-lived, single-use code from the PC, plus explicit approval on the PC with a matching verification number. Being on the same Wi-Fi grants nothing.
- Device IDs and tokens are generated with `crypto.randomBytes` (128-bit IDs, 256-bit tokens). The hub stores only SHA-256 hashes of tokens, codes and secrets.
- On Windows, the PC Agent encrypts its token with **DPAPI** (current Windows user). On other OSes it uses AES-256-GCM with an owner-only key file.
- All device endpoints and sockets require a device token. CORS and Origin checks allow only configured origins plus private-LAN dashboard origins.
- Input is validated with zod. There are no file uploads and no filesystem endpoints. Logs redact token, secret and code fields.

See [docs/phase-1-implementation.md](docs/phase-1-implementation.md) for the API, Socket.IO events, test results and known limitations, and [docs/architecture.md](docs/architecture.md) for the design.
