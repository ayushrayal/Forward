import { AppError } from '../errors/app-error.js';
import { isLoopbackHost, isPrivateIPv4 } from '../utils/network.js';

/**
 * Decides whether a browser Origin may talk to the hub.
 *  - Requests with no Origin (the PC Agent, curl, same-origin navigations) are allowed;
 *    they are still subject to token authentication.
 *  - Origins listed in CORS_ORIGINS are allowed.
 *  - Optionally, http://<private LAN IP or localhost>:<frontend port|api port>, so a phone can
 *    open the dashboard at whatever IP the PC currently has without hardcoding it.
 */
export function createOriginPolicy(config) {
  const allowList = new Set(config.cors.origins.map((origin) => origin.replace(/\/$/, '')));
  const lanPorts = new Set([String(config.frontend.publicPort), String(config.port)]);

  return function isOriginAllowed(origin) {
    if (!origin) return true;
    if (allowList.has(origin)) return true;
    if (!config.cors.allowPrivateNetworkOrigins) return false;
    let url;
    try {
      url = new URL(origin);
    } catch {
      return false;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    const port = url.port || (url.protocol === 'https:' ? '443' : '80');
    if (!lanPorts.has(port)) return false;
    return isPrivateIPv4(url.hostname) || isLoopbackHost(url.hostname);
  };
}

export function createOriginGuard(isOriginAllowed) {
  return (req, _res, next) => {
    if (isOriginAllowed(req.headers.origin)) return next();
    return next(AppError.forbidden('Origin not allowed'));
  };
}
