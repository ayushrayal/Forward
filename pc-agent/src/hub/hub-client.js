export class HubError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'HubError';
    this.status = status;
    this.code = code;
  }
}

/** Thin REST client for the hub's /api, unwrapping the standard response envelope. */
export class HubClient {
  constructor(baseUrl, { timeoutMs = 5000 } = {}) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.timeoutMs = timeoutMs;
  }

  async request(method, path, { body, token, headers = {} } = {}) {
    let response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          accept: 'application/json',
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new HubError(0, 'HUB_UNREACHABLE', `Cannot reach hub at ${this.baseUrl} (${error.name === 'TimeoutError' ? 'timeout' : error.cause?.code || error.message})`);
    }
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.success) {
      throw new HubError(response.status, payload?.meta?.code || 'HUB_ERROR', payload?.message || `Hub returned HTTP ${response.status}`);
    }
    return payload.data;
  }

  get(path, options) {
    return this.request('GET', path, options);
  }

  post(path, body, options = {}) {
    return this.request('POST', path, { ...options, body });
  }

  delete(path, options) {
    return this.request('DELETE', path, options);
  }
}
