/** Every response uses the same envelope: { success, message, data, meta, errors }. */
export function sendSuccess(res, { status = 200, message = 'OK', data = {}, meta = null } = {}) {
  return res.status(status).json({ success: true, message, data, meta, errors: null });
}

export function buildErrorBody({ message, code, errors = null }) {
  return { success: false, message, data: null, meta: { code }, errors };
}
