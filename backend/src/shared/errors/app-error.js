export class AppError extends Error {
  constructor(statusCode, code, message, errors = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.errors = errors;
  }

  static badRequest(message, errors = null, code = 'BAD_REQUEST') {
    return new AppError(400, code, message, errors);
  }

  static unauthorized(message = 'Authentication required') {
    return new AppError(401, 'UNAUTHORIZED', message);
  }

  static forbidden(message = 'Forbidden') {
    return new AppError(403, 'FORBIDDEN', message);
  }

  static notFound(message = 'Not found') {
    return new AppError(404, 'NOT_FOUND', message);
  }

  static conflict(message, code = 'CONFLICT') {
    return new AppError(409, code, message);
  }

  static gone(message, code = 'GONE') {
    return new AppError(410, code, message);
  }

  static tooManyRequests(message = 'Too many requests, slow down') {
    return new AppError(429, 'RATE_LIMITED', message);
  }
}
