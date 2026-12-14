import { AppError } from '../../shared/errors/app-error.js';
import { generateToken, hashSecret } from '../../shared/utils/crypto.js';

export const MAX_BROWSER_SESSIONS_PER_PC = 5;

/**
 * Lets the browser on a paired PC open the dashboard as that PC without a second pairing:
 * the PC Agent (holding the agent credential) asks for a one-time ticket, opens
 * http://…/link?ticket=…, and the page exchanges the ticket for a browser credential.
 * Tickets live 60 s, are single-use, and only their hashes are kept.
 */
export class BrowserSessionService {
  constructor({ deviceService, config, now = () => Date.now() }) {
    this.deviceService = deviceService;
    this.config = config;
    this.now = now;
    this.tickets = new Map();
  }

  createTicket(deviceId) {
    this.#prune();
    const ticket = generateToken();
    const expiresAt = this.now() + this.config.pairing.browserTicketTtlMs;
    this.tickets.set(hashSecret(ticket), { deviceId, expiresAt });
    return { ticket, expiresAt: new Date(expiresAt).toISOString() };
  }

  async redeem(ticket) {
    const key = hashSecret(ticket);
    const entry = this.tickets.get(key);
    this.tickets.delete(key);
    if (!entry || entry.expiresAt <= this.now() || !this.deviceService.getRaw(entry.deviceId)) {
      throw AppError.badRequest('This sign-in link is invalid or expired. Open the dashboard from the PC Agent again.', null, 'INVALID_TICKET');
    }
    const deviceToken = await this.deviceService.issueCredential(entry.deviceId, 'browser');
    // Each "Open dashboard" adds a browser credential to the SAME device (never a new device).
    // Keep the newest few (e.g. localhost + LAN origin + another browser) so they can't pile up.
    await this.deviceService.pruneCredentials(entry.deviceId, 'browser', MAX_BROWSER_SESSIONS_PER_PC);
    return { deviceToken, device: this.deviceService.getPublic(entry.deviceId) };
  }

  #prune() {
    const current = this.now();
    for (const [key, value] of this.tickets) if (value.expiresAt <= current) this.tickets.delete(key);
  }
}
