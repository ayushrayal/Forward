import { randomBytes } from 'node:crypto';
import http from 'node:http';
import QRCode from 'qrcode';
import { renderAgentPage } from './ui-page.js';

const MAX_BODY = 1024;

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > MAX_BODY) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
  });
}

/**
 * Loopback-only control page for the agent (http://127.0.0.1:47100).
 *
 * Protections:
 *  - Bound to 127.0.0.1, never the LAN.
 *  - Host header must be 127.0.0.1/localhost (blocks DNS-rebinding attacks).
 *  - Every API call must carry a per-process random nonce embedded in the page, and no
 *    CORS headers are sent, so other websites open in the PC's browser can neither read
 *    the pairing code nor approve a pairing.
 */
export function createUiServer({ agent, port, logger }) {
  const nonce = randomBytes(24).toString('base64url');
  let boundPort = port;

  const hostAllowed = (host) => host === `127.0.0.1:${boundPort}` || host === `localhost:${boundPort}`;

  const send = (res, status, body, type = 'application/json') => {
    res.writeHead(status, {
      'content-type': type,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy':
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'",
    });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };

  const server = http.createServer(async (req, res) => {
    try {
      if (!hostAllowed(req.headers.host)) return send(res, 421, { success: false, message: 'Misdirected request' });
      const url = new URL(req.url, `http://${req.headers.host}`);

      if (req.method === 'GET' && url.pathname === '/') {
        return send(res, 200, renderAgentPage({ nonce }), 'text/html; charset=utf-8');
      }
      if (!url.pathname.startsWith('/api/')) return send(res, 404, { success: false, message: 'Not found' });
      if (req.headers['x-forward-ui-nonce'] !== nonce) return send(res, 403, { success: false, message: 'Forbidden' });

      if (req.method === 'GET' && url.pathname === '/api/state') {
        const snapshot = agent.snapshot();
        let qrSvg = null;
        if (snapshot.pairing?.pairingUrl) {
          qrSvg = await QRCode.toString(snapshot.pairing.pairingUrl, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
        }
        return send(res, 200, { success: true, data: { ...snapshot, qrSvg } });
      }

      if (req.method === 'POST' && url.pathname === '/api/pairing/decision') {
        const body = await readJson(req);
        if (typeof body.approve !== 'boolean') return send(res, 400, { success: false, message: 'approve must be boolean' });
        const accepted = agent.answerConfirmation(body.approve);
        return send(res, accepted ? 200 : 409, { success: accepted, message: accepted ? 'Recorded' : 'Nothing to confirm' });
      }

      if (req.method === 'POST' && url.pathname === '/api/pairing/restart') {
        agent.restartPairing();
        return send(res, 200, { success: true, message: 'Generating a new code' });
      }

      if (req.method === 'POST' && url.pathname === '/api/dashboard-link') {
        const body = await readJson(req);
        const returnOrigin = typeof body.returnOrigin === 'string' && body.returnOrigin.length <= 200 ? body.returnOrigin : null;
        try {
          const link = await agent.createDashboardLink(returnOrigin);
          return send(res, 200, { success: true, data: { url: link } });
        } catch (error) {
          return send(res, 400, { success: false, message: error.message });
        }
      }

      return send(res, 404, { success: false, message: 'Not found' });
    } catch (error) {
      logger.warn('Agent UI request failed', { error: error.message });
      return send(res, 500, { success: false, message: error.message });
    }
  });

  return {
    nonce,
    start: () =>
      new Promise((resolve) => {
        server.once('error', (error) => {
          logger.warn(`Agent page could not start on 127.0.0.1:${port} (${error.code}); use the terminal instead.`);
          resolve(null);
        });
        server.listen(port, '127.0.0.1', () => {
          boundPort = server.address().port;
          resolve(boundPort);
        });
      }),
    stop: () => new Promise((resolve) => (server.listening ? server.close(() => resolve()) : resolve())),
  };
}
