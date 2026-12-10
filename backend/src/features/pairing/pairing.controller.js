import { AppError } from '../../shared/errors/app-error.js';
import { sendSuccess } from '../../shared/http/api-response.js';
import { secretHeaderSchema } from './pairing.schemas.js';

function readSecretHeader(req, header) {
  const parsed = secretHeaderSchema.safeParse(req.get(header));
  if (!parsed.success) throw AppError.unauthorized(`Missing or invalid ${header} header`);
  return parsed.data;
}

export function createPairingController({ pairingService }) {
  return {
    createSession(req, res) {
      const data = pairingService.createSession(req.validated.body);
      return sendSuccess(res, { status: 201, message: 'Pairing session created', data });
    },

    getSession(req, res) {
      const data = pairingService.getSessionStatus(req.validated.params.sessionId, readSecretHeader(req, 'x-pairing-secret'));
      return sendSuccess(res, { message: 'Pairing session status', data });
    },

    async confirm(req, res) {
      const data = await pairingService.confirm(
        req.validated.params.sessionId,
        readSecretHeader(req, 'x-pairing-secret'),
        req.validated.body.approve,
      );
      return sendSuccess(res, { message: data.status === 'confirmed' ? 'Pairing confirmed' : 'Pairing rejected', data });
    },

    cancel(req, res) {
      const data = pairingService.cancel(req.validated.params.sessionId, readSecretHeader(req, 'x-pairing-secret'));
      return sendSuccess(res, { message: 'Pairing session cancelled', data });
    },

    claim(req, res) {
      const data = pairingService.claim({ ...req.validated.body, auth: req.auth ?? null });
      return sendSuccess(res, { status: 202, message: 'Code accepted. Confirm the pairing on the PC.', data });
    },

    getClaim(req, res) {
      const data = pairingService.getClaimStatus(req.validated.params.claimId, readSecretHeader(req, 'x-claim-secret'));
      return sendSuccess(res, { message: 'Pairing request status', data });
    },
  };
}
