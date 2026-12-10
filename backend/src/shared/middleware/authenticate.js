import { AppError } from '../errors/app-error.js';

export function extractBearerToken(headerValue) {
  if (typeof headerValue !== 'string') return null;
  const match = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(headerValue.trim());
  return match ? match[1] : null;
}

/**
 * Requires a valid device credential (Authorization: Bearer <token>).
 * Sets req.auth = { device, credential }.
 */
export function createAuthenticate(deviceService, { optional = false } = {}) {
  return (req, _res, next) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      if (optional) return next();
      return next(AppError.unauthorized());
    }
    const auth = deviceService.authenticate(token);
    if (!auth) {
      if (optional) return next();
      return next(AppError.unauthorized('Device credential is invalid or has been revoked'));
    }
    req.auth = auth;
    return next();
  };
}

export function requireCredentialKind(kind) {
  return (req, _res, next) => {
    if (req.auth?.credential.kind !== kind) return next(AppError.forbidden(`This action requires a ${kind} credential`));
    return next();
  };
}
