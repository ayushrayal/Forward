import { AppError } from '../../shared/errors/app-error.js';
import {
  formatPairingCode,
  generateId,
  generatePairingCode,
  generateToken,
  generateVerificationCode,
  hashSecret,
  isWellFormedPairingCode,
  normalizePairingCode,
  verifySecret,
} from '../../shared/utils/crypto.js';

const ACTIVE = new Set(['pending', 'awaiting_confirmation']);
const INVALID_CODE_MESSAGE = 'That pairing code is invalid, expired or already used. Generate a new one on the PC.';

/**
 * Pairing flow (all state in memory; sessions are short-lived by design):
 *
 *   PC Agent  ── createSession ──▶ status "pending", shows code + QR (expires after PAIRING_CODE_TTL)
 *   Phone     ── claim(code) ────▶ status "awaiting_confirmation"; the code is burned (single use)
 *   PC Agent  ── confirm(yes/no) ─▶ "confirmed" → PC + phone registered, tokens issued once
 *                                  "rejected" / "expired" / "cancelled" otherwise
 *
 * Only hashes of codes and secrets are stored. Being on the same Wi-Fi grants nothing:
 * the phone must know the code shown on the PC, and the PC user must approve the
 * matching verification number.
 */
export class PairingService {
  constructor({ deviceService, config, logger, hubIdentity, getFrontendUrls, now = () => Date.now() }) {
    this.deviceService = deviceService;
    this.config = config;
    this.logger = logger;
    this.hubIdentity = hubIdentity;
    this.getFrontendUrls = getFrontendUrls;
    this.now = now;
    this.sessions = new Map();
    this.codeIndex = new Map();
    this.claimIndex = new Map();
    this.timer = null;
  }

  start(intervalMs = 1000) {
    this.timer = setInterval(() => this.sweep(), intervalMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  createSession({ deviceName, installId, agentVersion, network }) {
    this.sweep();
    const installIdHash = hashSecret(installId);

    // One live session per PC Agent installation: a new request replaces the old one.
    for (const session of this.sessions.values()) {
      if (session.pc.installIdHash === installIdHash && ACTIVE.has(session.status)) this.#finish(session, 'cancelled');
    }

    let code;
    let codeHash;
    do {
      code = generatePairingCode();
      codeHash = hashSecret(code);
    } while (this.codeIndex.has(codeHash));

    const sessionSecret = generateToken();
    const createdAt = this.now();
    const session = {
      id: generateId('pair'),
      codeHash,
      secretHash: hashSecret(sessionSecret),
      status: 'pending',
      createdAt,
      expiresAt: createdAt + this.config.pairing.codeTtlMs,
      finishedAt: null,
      pc: { name: deviceName, installIdHash, agentVersion, network },
      claim: null,
      result: null,
    };
    this.sessions.set(session.id, session);
    this.codeIndex.set(codeHash, session.id);
    this.logger?.info('Pairing session created', { sessionId: session.id, pcName: deviceName });

    const frontendUrls = this.getFrontendUrls();
    return {
      sessionId: session.id,
      sessionSecret,
      code,
      displayCode: formatPairingCode(code),
      expiresAt: new Date(session.expiresAt).toISOString(),
      hubId: this.hubIdentity.hubId,
      frontendUrls,
      pairingUrls: frontendUrls.map((url) => `${url}/pair?code=${code}`),
    };
  }

  getSessionStatus(sessionId, sessionSecret) {
    const session = this.#agentSession(sessionId, sessionSecret);
    // Current dashboard URLs, so the agent can refresh its QR code if this PC's IP changed mid-pairing.
    return { ...this.#sessionView(session), frontendUrls: this.getFrontendUrls() };
  }

  claim({ code, deviceName, auth }) {
    this.sweep();
    const normalized = normalizePairingCode(code);
    if (!isWellFormedPairingCode(normalized)) {
      throw AppError.badRequest(INVALID_CODE_MESSAGE, null, 'INVALID_PAIRING_CODE');
    }
    const sessionId = this.codeIndex.get(hashSecret(normalized));
    const session = sessionId ? this.sessions.get(sessionId) : null;
    if (!session || session.status !== 'pending' || session.expiresAt <= this.now()) {
      this.logger?.warn('Rejected pairing claim with an invalid or used code');
      throw AppError.badRequest(INVALID_CODE_MESSAGE, null, 'INVALID_PAIRING_CODE');
    }
    if (auth && auth.device.type !== 'android') {
      throw AppError.forbidden('Only Android devices pair with a code. PC browsers open the dashboard from the PC Agent.');
    }

    const claimSecret = generateToken();
    const claimId = generateId('claim');
    session.status = 'awaiting_confirmation';
    session.expiresAt = this.now() + this.config.pairing.confirmTtlMs;
    session.claim = {
      id: claimId,
      secretHash: hashSecret(claimSecret),
      deviceName: auth ? auth.device.name : deviceName,
      existingDeviceId: auth?.device.id ?? null,
      verificationCode: generateVerificationCode(),
      claimedAt: new Date(this.now()).toISOString(),
    };
    // Single use: the code can never be claimed again, even if the PC rejects.
    this.codeIndex.delete(session.codeHash);
    this.claimIndex.set(claimId, session.id);
    this.logger?.info('Pairing code claimed; waiting for PC confirmation', { sessionId: session.id });

    return {
      claimId,
      claimSecret,
      status: session.status,
      verificationCode: session.claim.verificationCode,
      pc: { name: session.pc.name },
      expiresAt: new Date(session.expiresAt).toISOString(),
    };
  }

  getClaimStatus(claimId, claimSecret) {
    this.sweep();
    const sessionId = this.claimIndex.get(claimId);
    const session = sessionId ? this.sessions.get(sessionId) : null;
    if (!session || !verifySecret(claimSecret, session.claim.secretHash)) {
      throw AppError.notFound('Pairing request not found or no longer available');
    }
    const view = {
      status: session.status,
      expiresAt: new Date(session.expiresAt).toISOString(),
      verificationCode: session.claim.verificationCode,
      pc: { name: session.pc.name, deviceId: session.result?.pcDeviceId ?? null },
      device: null,
      deviceToken: null,
    };
    if (session.status === 'confirmed') {
      view.device = this.deviceService.getRaw(session.result.phoneDeviceId)
        ? this.deviceService.getPublic(session.result.phoneDeviceId)
        : null;
      // The phone's token is handed over exactly once.
      if (session.result.phoneToken) {
        view.deviceToken = session.result.phoneToken;
        session.result.phoneToken = null;
      }
    }
    return view;
  }

  async confirm(sessionId, sessionSecret, approve) {
    const session = this.#agentSession(sessionId, sessionSecret);
    this.sweep();
    if (session.status !== 'awaiting_confirmation') {
      throw AppError.conflict(`Pairing session is ${session.status}, nothing to confirm`, 'PAIRING_NOT_AWAITING_CONFIRMATION');
    }
    if (!approve) {
      this.#finish(session, 'rejected');
      this.logger?.info('Pairing rejected on the PC', { sessionId });
      return { status: 'rejected' };
    }

    const { device: pc } = await this.deviceService.upsertWindowsDevice({
      name: session.pc.name,
      installIdHash: session.pc.installIdHash,
      network: session.pc.network,
      agentVersion: session.pc.agentVersion,
    });
    const pcToken = await this.deviceService.issueCredential(pc.id, 'agent', { replaceKind: true });

    let phone = session.claim.existingDeviceId ? this.deviceService.getRaw(session.claim.existingDeviceId) : null;
    let phoneToken = null;
    if (!phone) {
      phone = await this.deviceService.createAndroidDevice({ name: session.claim.deviceName });
      phoneToken = await this.deviceService.issueCredential(phone.id, 'browser');
    }

    session.result = { pcDeviceId: pc.id, phoneDeviceId: phone.id, phoneToken };
    this.#finish(session, 'confirmed');
    this.logger?.info('Pairing confirmed', { sessionId, pcDeviceId: pc.id, phoneDeviceId: phone.id });

    return {
      status: 'confirmed',
      hubId: this.hubIdentity.hubId,
      deviceId: pc.id,
      deviceToken: pcToken,
      device: this.deviceService.getPublic(pc.id),
      pairedWith: { id: phone.id, name: phone.name },
    };
  }

  cancel(sessionId, sessionSecret) {
    const session = this.#agentSession(sessionId, sessionSecret);
    if (ACTIVE.has(session.status)) this.#finish(session, 'cancelled');
    return this.#sessionView(session);
  }

  /** Expires stale sessions and forgets finished ones after a short retention window. */
  sweep() {
    const current = this.now();
    for (const session of this.sessions.values()) {
      if (ACTIVE.has(session.status) && session.expiresAt <= current) {
        this.#finish(session, 'expired');
        this.logger?.info('Pairing session expired', { sessionId: session.id });
      } else if (!ACTIVE.has(session.status) && current - session.finishedAt > this.config.pairing.finishedRetentionMs) {
        this.sessions.delete(session.id);
        if (session.claim) this.claimIndex.delete(session.claim.id);
      }
    }
  }

  #finish(session, status) {
    session.status = status;
    session.finishedAt = this.now();
    this.codeIndex.delete(session.codeHash);
  }

  #agentSession(sessionId, sessionSecret) {
    const session = this.sessions.get(sessionId);
    if (!session || !verifySecret(sessionSecret, session.secretHash)) {
      throw AppError.notFound('Pairing session not found or no longer available');
    }
    return session;
  }

  #sessionView(session) {
    return {
      sessionId: session.id,
      status: session.status,
      expiresAt: new Date(session.expiresAt).toISOString(),
      claim: session.claim
        ? { deviceName: session.claim.deviceName, verificationCode: session.claim.verificationCode, claimedAt: session.claim.claimedAt }
        : null,
    };
  }
}
