export class ApiError extends Error {
  constructor(status, code, message, errors = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.errors = errors;
  }

  get isNetwork() {
    return this.status === 0;
  }
}

/**
 * Same-origin calls to the hub's /api (Vite proxies them in development, the hub serves
 * them directly in single-port mode). Unwraps the { success, message, data } envelope.
 */
export async function apiRequest(path, { method = 'GET', body, token, headers = {}, timeoutMs = 8000 } = {}) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const reason = error?.name === 'TimeoutError' ? 'The hub did not respond in time.' : 'Cannot reach the Forward hub.';
    throw new ApiError(0, 'NETWORK', reason);
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) {
    throw new ApiError(
      response.status,
      payload?.meta?.code ?? 'HTTP_ERROR',
      payload?.message ?? `Request failed (HTTP ${response.status})`,
      payload?.errors ?? null,
    );
  }
  return { data: payload.data, meta: payload.meta, message: payload.message };
}
