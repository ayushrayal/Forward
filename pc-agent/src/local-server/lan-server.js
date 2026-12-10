import { createHash, createHmac } from 'node:crypto';
import http from 'node:http';

export function pingProof(token, challenge) {
  const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');
  return createHmac('sha256', Buffer.from(tokenHash, 'hex')).update(`ping:${challenge}`, 'utf8').digest('hex');
}

/**
 * The only thing the agent exposes to the LAN: GET /forward/ping?challenge=<32 hex>.
 * It answers with an HMAC proof derived from the device token (never the token itself),
 * so the hub — or a paired phone, via the hub — can confirm this exact PC is reachable at
 * this address. No files, paths or device details are served. Everything else is 404.
 */
export function createLanServer({ host, port, getToken, version, logger }) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://agent.local');
    const headers = {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      // Public, secret-free response so a paired phone can test the direct route from its browser.
      'access-control-allow-origin': '*',
      'x-content-type-options': 'nosniff',
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...headers, 'access-control-allow-methods': 'GET', 'access-control-max-age': '600' });
      return res.end();
    }
    if (req.method !== 'GET' || url.pathname !== '/forward/ping') {
      res.writeHead(404, headers);
      return res.end(JSON.stringify({ success: false, message: 'Not found' }));
    }
    const challenge = url.searchParams.get('challenge') ?? '';
    const token = getToken();
    const proof = token && /^[a-f0-9]{32}$/.test(challenge) ? pingProof(token, challenge) : null;
    res.writeHead(200, headers);
    return res.end(JSON.stringify({ service: 'forward-agent', version, paired: Boolean(token), proof }));
  });

  server.headersTimeout = 5000;
  server.requestTimeout = 5000;

  return {
    start: () =>
      new Promise((resolve) => {
        server.once('error', (error) => {
          logger?.warn(`LAN reachability endpoint could not start on ${host}:${port} (${error.code}). Direct-route checks will fail.`);
          resolve(null);
        });
        server.listen(port, host, () => resolve(server.address().port));
      }),
    stop: () => new Promise((resolve) => (server.listening ? server.close(() => resolve()) : resolve())),
    get port() {
      return server.address()?.port ?? port;
    },
  };
}
