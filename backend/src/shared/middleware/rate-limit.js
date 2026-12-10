import { AppError } from '../errors/app-error.js';

/**
 * Small fixed-window, in-memory rate limiter keyed by client IP. Good enough for a
 * single-user LAN hub; it exists to make pairing-code guessing impractical.
 */
export function createRateLimiter({ windowMs, max, keyPrefix = 'rl', now = () => Date.now() }) {
  const hits = new Map();

  const middleware = (req, _res, next) => {
    const key = `${keyPrefix}:${req.ip}`;
    const current = now();
    let entry = hits.get(key);
    if (!entry || current >= entry.resetAt) {
      entry = { count: 0, resetAt: current + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) return next(AppError.tooManyRequests());
    if (hits.size > 10_000) {
      for (const [k, v] of hits) if (current >= v.resetAt) hits.delete(k);
    }
    return next();
  };

  middleware.reset = () => hits.clear();
  return middleware;
}
