import { AppError } from '../errors/app-error.js';
import { buildErrorBody } from '../http/api-response.js';

export function notFoundHandler(req, _res, next) {
  next(AppError.notFound(`Route ${req.method} ${req.path} does not exist`));
}

export function createErrorHandler(logger) {
  // Express recognises error handlers by their 4-argument signature.
  return (error, req, res, _next) => {
    if (error instanceof AppError) {
      return res.status(error.statusCode).json(buildErrorBody(error));
    }

    if (error?.type === 'entity.parse.failed') {
      return res.status(400).json(buildErrorBody({ message: 'Request body is not valid JSON', code: 'INVALID_JSON' }));
    }
    if (error?.type === 'entity.too.large') {
      return res.status(413).json(buildErrorBody({ message: 'Request body is too large', code: 'PAYLOAD_TOO_LARGE' }));
    }

    logger.error('Unhandled request error', { method: req.method, path: req.path, error: error?.message });
    if (error?.stack) logger.debug(error.stack);
    return res.status(500).json(buildErrorBody({ message: 'Internal server error', code: 'INTERNAL_ERROR' }));
  };
}
