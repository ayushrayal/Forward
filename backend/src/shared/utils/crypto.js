import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

// Crockford-style alphabet: no I, L, O, U to avoid look-alike characters.
const PAIRING_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const PAIRING_CODE_LENGTH = 8;

/** 128-bit random identifier, URL-safe, with a readable prefix (e.g. dev_…, pair_…). */
export function generateId(prefix) {
  return `${prefix}_${randomBytes(16).toString('base64url')}`;
}

/** 256-bit random bearer secret. Only its SHA-256 hash is ever stored by the hub. */
export function generateToken() {
  return randomBytes(32).toString('base64url');
}

export function hashSecret(secret) {
  return createHash('sha256').update(String(secret), 'utf8').digest('hex');
}

export function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

export function verifySecret(secret, expectedHash) {
  if (typeof secret !== 'string' || !secret) return false;
  return safeEqualHex(hashSecret(secret), expectedHash);
}

export function hmacHex(keyHex, message) {
  return createHmac('sha256', Buffer.from(keyHex, 'hex')).update(message, 'utf8').digest('hex');
}

/** 8 characters from a 32-symbol alphabet → 40 bits, combined with expiry, single use and rate limits. */
export function generatePairingCode() {
  let code = '';
  for (let i = 0; i < PAIRING_CODE_LENGTH; i += 1) {
    code += PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)];
  }
  return code;
}

/** Accepts user input like "ab3k-9xz2" or "AB3K 9XZ2" and maps look-alikes (O→0, I/L→1). */
export function normalizePairingCode(input) {
  return String(input ?? '')
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

export function isWellFormedPairingCode(code) {
  return code.length === PAIRING_CODE_LENGTH && [...code].every((ch) => PAIRING_ALPHABET.includes(ch));
}

export function formatPairingCode(code) {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** Short number both screens show so the user can verify the right phone is pairing. */
export function generateVerificationCode() {
  return String(randomInt(0, 10_000)).padStart(4, '0');
}
