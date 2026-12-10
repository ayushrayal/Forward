import { AppError } from '../errors/app-error.js';

export function formatZodIssues(issues) {
  return issues.map((issue) => ({
    field: issue.path.join('.') || null,
    message: issue.message,
  }));
}

/**
 * Validates req.body / req.params / req.query against zod schemas and replaces them with
 * the parsed (stripped, coerced) values. Unknown keys are dropped by the schemas.
 */
export function validate({ body, params, query } = {}) {
  return (req, _res, next) => {
    const targets = [
      ['body', body],
      ['params', params],
      ['query', query],
    ];
    for (const [key, schema] of targets) {
      if (!schema) continue;
      const result = schema.safeParse(req[key] ?? {});
      if (!result.success) {
        return next(AppError.badRequest('Request validation failed', formatZodIssues(result.error.issues), 'VALIDATION_FAILED'));
      }
      // Express 5 exposes req.query as a getter, so store parsed values separately.
      req.validated = { ...(req.validated ?? {}), [key]: result.data };
    }
    return next();
  };
}
