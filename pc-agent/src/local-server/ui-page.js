/** Self-contained HTML for the agent's loopback page. All dynamic text is set via textContent. */
export function renderAgentPage({ nonce }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Forward PC Agent</title>
<style>
  :root { color-scheme: dark; --bg:#0a0b0d; --panel:#121418; --line:#ffffff14; --text:#eceef2; --muted:#8b919c; --brand:#b4f35c; --ok:#4ade80; --warn:#fbbf24; --bad:#f87171; }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; background: radial-gradient(1200px 600px at 80% -10%, #b4f35c12, transparent 60%), var(--bg); color:var(--text); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; display:flex; justify-content:center; padding:40px 16px; }
  main { width:100%; max-width:520px; }
  header { display:flex; align-items:center; gap:12px; margin-bottom:28px; }
  .logo { width:36px; height:36px; border-radius:10px; background:var(--brand); display:grid; place-items:center; color:#0a0b0d; font-weight:800; }
  h1 { font-size:20px; margin:0; letter-spacing:-0.02em; }
  .sub { color:var(--muted); font-size:13px; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:18px; padding:22px; margin-bottom:16px; }
  .pill { display:inline-flex; align-items:center; gap:8px; font-size:13px; padding:5px 12px; border-radius:999px; background:#ffffff0a; border:1px solid var(--line); }
  .dot { width:8px; height:8px; border-radius:50%; background:var(--muted); }
  .dot.ok { background:var(--ok); box-shadow:0 0 0 4px #4ade8022; } .dot.warn { background:var(--warn); } .dot.bad { background:var(--bad); }
  .qr { background:#fff; border-radius:14px; padding:10px; width:220px; margin:8px auto 18px; }
  .qr svg { display:block; width:100%; height:auto; }
  .code { font: 600 34px/1 ui-monospace, "Cascadia Code", Consolas, monospace; letter-spacing:0.12em; text-align:center; }
  .muted { color:var(--muted); font-size:13px; }
  .center { text-align:center; }
  .verify { font: 700 44px/1 ui-monospace, Consolas, monospace; letter-spacing:0.2em; color:var(--brand); text-align:center; margin:12px 0; }
  .row { display:flex; gap:10px; margin-top:16px; }
  button { flex:1; font:inherit; font-weight:600; border-radius:12px; padding:12px 14px; border:1px solid var(--line); background:#ffffff0d; color:var(--text); cursor:pointer; }
  button.primary { background:var(--brand); color:#0a0b0d; border-color:transparent; }
  button.danger { color:var(--bad); }
  button:disabled { opacity:.5; cursor:default; }
  dl { display:grid; grid-template-columns: 120px 1fr; gap:8px 12px; margin:0; font-size:13px; }
  dt { color:var(--muted); } dd { margin:0; word-break:break-all; font-family: ui-monospace, Consolas, monospace; }
  .hidden { display:none; }
  a { color:var(--brand); }
</style>
</head>
<body>
<main>
  <header>
    <div class="logo">→</div>
    <div><h1>Forward PC Agent</h1><div class="sub" id="deviceName">—</div></div>
  </header>

  <div class="card">
    <span class="pill"><span class="dot" id="phaseDot"></span><span id="phaseText">Loading…</span></span>
    <p class="muted" id="message" style="margin:12px 0 0"></p>
    <ul class="muted" id="attempts" style="margin:10px 0 0; padding-left:18px; font-size:12px"></ul>
  </div>

  <div class="card hidden" id="pairCard">
    <div class="center muted">Scan with the Android camera, or enter the code in Forward</div>
    <div class="qr" id="qr"></div>
    <div class="code" id="code">—</div>
    <p class="center muted" id="expiry"></p>
    <p class="center muted" style="word-break:break-all" id="pairUrl"></p>
    <div class="row"><button id="newCode">New code</button></div>
  </div>

  <div class="card hidden" id="confirmCard">
    <div><strong id="claimName"></strong> wants to pair with this PC.</div>
    <p class="muted">Only allow it if the phone shows this same number:</p>
    <div class="verify" id="verifyCode"></div>
    <div class="row"><button class="danger" id="reject">Reject</button><button class="primary" id="approve">Allow</button></div>
  </div>

  <div class="card hidden" id="returnNotice">
    <strong>Opening Forward on this PC</strong>
    <p class="muted" id="returnText" style="margin:6px 0 0"></p>
  </div>

  <div class="card hidden" id="connectedCard">
    <button class="primary" id="openDashboard" style="width:100%">Open Forward dashboard on this PC</button>
    <p class="muted center" id="linkError"></p>
  </div>

  <div class="card">
    <dl>
      <dt>Device ID</dt><dd id="deviceId">not paired</dd>
      <dt>Hub</dt><dd id="hub">—</dd>
      <dt>This PC</dt><dd id="lan">—</dd>
      <dt>Phone URL</dt><dd id="phoneUrl">—</dd>
      <dt>Version</dt><dd id="version">—</dd>
    </dl>
  </div>
</main>
<script>
  const NONCE = ${JSON.stringify(nonce)};
  // Dashboard origin to return to (the agent validates it before issuing a sign-in link).
  const RETURN_ORIGIN = new URLSearchParams(location.search).get('return');
  const $ = (id) => document.getElementById(id);
  const api = (path, options = {}) => fetch(path, { ...options, headers: { 'x-forward-ui-nonce': NONCE, 'content-type': 'application/json', ...(options.headers || {}) } }).then((r) => r.json());
  const phaseStyle = { connected: ['ok', 'Online'], pairing: ['warn', 'Ready to pair'], 'awaiting-confirmation': ['warn', 'Confirm pairing'], connecting: ['warn', 'Connecting'], reconnecting: ['warn', 'Reconnecting'], discovering: ['warn', 'Finding hub'], 'hub-unreachable': ['bad', 'Hub not found'], error: ['bad', 'Error'], starting: ['', 'Starting'] };
  let state = null;

  async function refresh() {
    try {
      const res = await api('/api/state');
      state = res.data;
      render();
    } catch {
      $('phaseText').textContent = 'Agent not responding';
      $('phaseDot').className = 'dot bad';
    }
  }

  function render() {
    const [cls, label] = phaseStyle[state.phase] || ['', state.phase];
    $('phaseDot').className = 'dot ' + cls;
    $('phaseText').textContent = label;
    $('message').textContent = state.message || '';
    $('deviceName').textContent = state.deviceName;
    $('deviceId').textContent = state.deviceId || 'not paired';
    $('hub').textContent = state.hub ? state.hub.name + ' · ' + state.hub.url + ' (' + state.hub.source + ')' : 'not found';
    $('lan').textContent = state.lanPort ? state.addresses.map((a) => a.address + ':' + state.lanPort).join(', ') || 'no LAN address' : 'endpoint not running';
    $('version').textContent = state.version;
    $('phoneUrl').textContent = state.phoneUrl || 'unknown until the hub is found';
    const list = $('attempts');
    list.textContent = '';
    for (const a of state.attempts || []) {
      const li = document.createElement('li');
      li.textContent = a.method + ' ' + a.url + ': ' + a.reason;
      list.appendChild(li);
    }

    const pairing = state.pairing && !state.paired && !state.pendingConfirmation;
    $('pairCard').classList.toggle('hidden', !pairing);
    if (pairing) {
      $('qr').innerHTML = state.qrSvg || '';
      $('code').textContent = state.pairing.displayCode;
      $('pairUrl').textContent = state.pairing.pairingUrl || '';
      const secs = Math.max(0, Math.round((Date.parse(state.pairing.expiresAt) - Date.now()) / 1000));
      $('expiry').textContent = 'Expires in ' + Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0') + ' · single use';
    }
    const confirm = state.pendingConfirmation;
    $('confirmCard').classList.toggle('hidden', !confirm);
    if (confirm) {
      $('claimName').textContent = confirm.deviceName;
      $('verifyCode').textContent = confirm.verificationCode;
    }
    $('connectedCard').classList.toggle('hidden', !(state.paired && state.phase === 'connected'));
    // Arrived from the dashboard's "Open Forward dashboard on this PC" button.
    $('returnNotice').classList.toggle('hidden', !RETURN_ORIGIN);
    if (RETURN_ORIGIN) {
      $('returnText').textContent = state.paired && state.phase === 'connected'
        ? 'Click the button below to sign ' + RETURN_ORIGIN + ' in as this PC.'
        : state.paired
          ? 'Waiting for the connection to the hub… the button appears when this PC is online.'
          : 'This PC is not paired yet. Enter the code below on your Android phone and allow it here; then you can open the dashboard.';
    }
  }

  async function decide(approve) {
    $('approve').disabled = $('reject').disabled = true;
    await api('/api/pairing/decision', { method: 'POST', body: JSON.stringify({ approve }) });
    $('approve').disabled = $('reject').disabled = false;
    refresh();
  }
  $('approve').onclick = () => decide(true);
  $('reject').onclick = () => decide(false);
  $('newCode').onclick = () => api('/api/pairing/restart', { method: 'POST' }).then(refresh);
  $('openDashboard').onclick = async () => {
    $('linkError').textContent = '';
    const res = await api('/api/dashboard-link', { method: 'POST', body: JSON.stringify(RETURN_ORIGIN ? { returnOrigin: RETURN_ORIGIN } : {}) });
    if (!res.success) $('linkError').textContent = res.message;
    else if (RETURN_ORIGIN) location.assign(res.data.url); // back to the tab the user came from
    else window.open(res.data.url, '_blank', 'noopener');
  };

  refresh();
  setInterval(refresh, 1000);
</script>
</body>
</html>`;
}
