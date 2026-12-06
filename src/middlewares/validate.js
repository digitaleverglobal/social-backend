import { validationResult } from 'express-validator';
import { ApiError } from '../utils/ApiError.js';

/** Run express-validator chains, then fail with 422 and field errors if any. */
export const validate = (chains) => [
  ...chains,
  (req, _res, next) => {
    const result = validationResult(req);
    if (result.isEmpty()) return next();
    const details = result.array().map((e) => ({ field: e.path, message: e.msg }));
    return next(ApiError.unprocessable(details[0]?.message || 'Validation failed', { code: 'VALIDATION', details }));
  },
];
