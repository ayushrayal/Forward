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

The hub prints where it can be reached **right now**, and prints it again whenever Windows switches networks:

```
[hub:network] Active interface: Wi-Fi 10.71.4.23 (default route)
[hub:network] Backend reachable at: http://10.71.4.23:4000  (health: /api/health)
[hub:network] Dashboard for phones: http://10.71.4.23:5173
```

On **every other PC**: install Node.js, copy the project, run `npm install`, then start only the agent:

```powershell
npm run agent
```

The agent looks for the hub in this order, and logs the method that worked (or why each one failed):

1. `FORWARD_HUB_URL` from `pc-agent\.env`, if set.
2. **This PC** (`http://127.0.0.1:4000`). On the hub laptop this always works, whatever its IP is.
3. The hub URL that worked last time. If it no longer answers, the agent says it's stale and forgets it.
4. mDNS (`_forward-hub._tcp`). Phone hotspots often block it.
5. A scan of this PC's own `/24` subnet for port 4000. This finds a hub on another PC when mDNS is blocked.

If none of these work, set `FORWARD_HUB_URL=http://<hub PC IP>:4000` in `pc-agent\.env`.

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

### Using the dashboard on a PC

A PC browser never uses the phone-pairing form. Open the dashboard (http://localhost:5173) on the PC:

- **Not signed in yet:** the dashboard recognises that it's open on a PC and shows **Open Forward dashboard on this PC**. That opens the PC Agent page (http://127.0.0.1:47100). Click the same button there, and you come back to the dashboard signed in as this PC.
- **Signed in:** the dashboard shows **This PC** with its name, ID and live status, plus your other devices. Refreshing keeps you signed in.

Being on the PC or on the same network never signs a browser in. Only the agent's one-time link does, and the agent sends that link only back to a real Forward dashboard address. `http://localhost:5173` and `http://<LAN IP>:5173` count as separate websites, so each one is signed in separately. Both stay the same PC device, never a duplicate, and each PC keeps at most 5 browser sign-ins.

| Browser | Not signed in | Signed in |
| --- | --- | --- |
| Windows PC (with the agent) | *Open Forward dashboard on this PC* | **This PC** card + devices |
| Android phone | *Pair with a PC* (code entry, verification number) | Devices, with the phone marked *This device* |
| Anything else | Both options | (as the device it signed in as) |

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

Then make sure the network itself is set to **Private**: *Settings → Network & internet → Wi-Fi → (your network or the phone hotspot) → Network profile type → Private*. A hotspot joined for the first time is usually marked **Public**, and these rules won't apply to it. The hub and agent now check this at startup and after every network change, and log a warning naming the network if it is Public.

The same check and fix from PowerShell (the second command needs Administrator):

```powershell
Get-NetConnectionProfile | Select-Object InterfaceAlias, Name, NetworkCategory
Set-NetConnectionProfile -InterfaceAlias "Wi-Fi" -NetworkCategory Private
```

Windows remembers the choice per network name, so you only do this once per hotspot.

If you ever clicked **Cancel** on the "Allow Node.js" prompt, Windows created a **Block** rule for `node.exe`, and block rules override the allow rules above. Check for it with:

```powershell
Get-NetFirewallApplicationFilter -Program "*node.exe" | Get-NetFirewallRule | Select-Object DisplayName, Enabled, Direction, Action, Profile
```

Delete or disable any `Block` entry for the Private profile (*Windows Defender Firewall → Advanced settings → Inbound Rules*).

Never open these ports on the Public profile or forward them on a router. The PC Agent page (47100) only listens on 127.0.0.1.

## Android testing

1. Connect the phone and the hub PC to the same network.
2. On the phone, open Chrome at the URL the hub printed (`http://192.168.x.x:5173`). The header pill should say **Not paired** (hub reachable). **Hub unreachable** means a firewall or network problem; see Troubleshooting.
3. Pair as described above.
4. Check: the dashboard shows the PC as **Online**, and the counts are correct. Stop the agent with Ctrl+C: the card changes to **Offline / Registered but not reachable** within a second. Restart it: it comes back online with the same device ID.
5. Open the PC's details → **Test from this browser**. This checks whether the phone can reach that PC directly, which file transfers will need in Phase 2.

## Finding the laptop's current IP

The IP changes whenever the laptop switches networks. Any one of these shows the current one:

- **Hub terminal:** the `Dashboard for phones:` line. It's printed at startup and again after every network change.
- **Agent page** http://127.0.0.1:47100: the **Phone URL** row.
- **PowerShell:** `ipconfig`, then look for *IPv4 Address* under **Wireless LAN adapter Wi-Fi**. Ignore `vEthernet`, `Local Area Connection*` and VirtualBox/VMware adapters.

## Phone hotspot setup (Android phone + Windows laptop)

This works without any external Wi-Fi. The phone's 5G data stays on, and that's normal.

1. On the phone, turn on **Hotspot**. Connect the laptop to it, and wait until Windows shows it as connected.
2. On the laptop, set the hotspot network to **Private** (see Windows Firewall). Watch for a `PUBLIC` warning in the hub log.
3. On the laptop, run `npm run dev` and, in a second terminal, `npm run agent`. If they were already running, you don't need to restart them: within about 5 seconds the hub logs `Network changed: … → …` with the new URLs, and the agent reconnects through `127.0.0.1` (no re-pairing).
4. On the phone, open Chrome at the hub's `Dashboard for phones:` URL (e.g. `http://10.71.4.23:5173`). Use the **current** address. An address from your home Wi-Fi (e.g. `192.168.1.212`) no longer exists on the hotspot.
5. Optional check from the phone: open `http://<laptop IP>:4000/api/health`. It should show `"status":"ok"`.
6. Pair: scan the QR code shown by the agent (it uses the current IP and is refreshed automatically if the IP changes), confirm the matching number on the laptop.

Phone → laptop works on every Android hotspot, because the phone is the gateway. **Laptop ↔ laptop** may be blocked by the hotspot's *client isolation*, depending on the phone model. A second PC's agent then reports each failed discovery method and its reason. Forward reports this honestly; the workaround is a normal Wi-Fi router.

**After a network change, the phone is a new website to Chrome.** The browser keeps Forward's login per address (`http://IP:port`). When the laptop's IP changes, the phone has to pair again once on the new address. The laptop keeps its device ID and never re-pairs. The laptop often keeps its IP while the hotspot stays on, but newer Android versions may choose a new address range when the hotspot is restarted.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Phone shows *Hub unreachable* / page won't load | Firewall rules + network set to **Private**; open the hub PC's **current** IP (see *Finding the laptop's current IP*). |
| `ERR_NETWORK_CHANGED` on the phone | Chrome's network changed during the load (e.g. Wi-Fi dropped while the hotspot came up). Wait until the hotspot shows the laptop as connected, then reload. If the laptop's IP changed, open the new URL. The dashboard retries by itself once the phone is back online. |
| Agent says *No Forward hub found* | The agent logs each method it tried and why it failed (refused = hub not running; timed out = no device at that IP; unreachable = address belongs to another network). Start the hub, or set `FORWARD_HUB_URL` in `pc-agent\.env`. |
| Agent logs *Stored hub URL … is stale* | Expected after a network switch. The old IP is dropped and the hub is found again (on the hub laptop, via `127.0.0.1`). |
| *Hub only* / *not answering a direct check* | Allow TCP 47101 (Private) on that PC; hotspot may isolate clients. |
| Phone goes *Offline* when you switch apps | Expected: Android pauses background tabs. It comes back as soon as Forward is in front again. |
| Pairing code rejected | Codes expire after 5 minutes and work once. The agent creates a new one automatically. |
| Start over on a PC | `npm run agent:reset`, then `npm run agent`. |
| `Failed to resolve import "lucide-react"` or `ERR_MODULE_NOT_FOUND` (e.g. `express`) | `npm install` did not finish. Pause OneDrive syncing (it locks files mid-install), delete `node_modules` and `frontend\node_modules`, run `npm ci` from the repo root, and wait for `added N packages` with no `npm error` lines. Always install from the repo root, not inside `backend` or `frontend`. |

## Security summary

- Devices are trusted only after pairing: a short-lived, single-use code from the PC, plus explicit approval on the PC with a matching verification number. Being on the same Wi-Fi grants nothing.
- Device IDs and tokens are generated with `crypto.randomBytes` (128-bit IDs, 256-bit tokens). The hub stores only SHA-256 hashes of tokens, codes and secrets.
- On Windows, the PC Agent encrypts its token with **DPAPI** (current Windows user). On other OSes it uses AES-256-GCM with an owner-only key file.
- All device endpoints and sockets require a device token. CORS and Origin checks allow only configured origins plus private-LAN dashboard origins.
- Input is validated with zod. There are no file uploads and no filesystem endpoints. Logs redact token, secret and code fields.

See [docs/phase-1-implementation.md](docs/phase-1-implementation.md) for the API, Socket.IO events, test results and known limitations, and [docs/architecture.md](docs/architecture.md) for the design.
