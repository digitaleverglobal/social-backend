import multer from 'multer';
import { UniqueConstraintError, ValidationError, ForeignKeyConstraintError } from 'sequelize';
import { ApiError } from '../utils/ApiError.js';
import { MetaApiError } from '../services/metaService.js';
import { logger } from '../utils/logger.js';
import { config } from '../config/env.js';

// MySQL reports a column name for single-column unique keys, but the index name
// (e.g. "channels_platform_external_id_unique") for composite ones, so match by substring.
const UNIQUE_MESSAGES = [
  ['email', 'That email address is already in use'],
  ['shortcut', 'That shortcut is already in use'],
  ['external_id', 'That account is already connected'],
  ['name', 'That name is already taken'],
];
const uniqueMessage = (fields = []) =>
  UNIQUE_MESSAGES.find(([key]) => fields.some((f) => String(f).includes(key)))?.[1] ||
  'A record with the same value already exists';

export function notFoundHandler(req, _res, next) {
  next(ApiError.notFound(`Route ${req.method} ${req.originalUrl} not found`));
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  let status = 500;
  let body = { message: 'Internal server error' };

  if (err instanceof ApiError) {
    status = err.status;
    body = { message: err.message, code: err.code, details: err.details };
  } else if (err instanceof UniqueConstraintError) {
    status = 409;
    const fields = err.errors?.map((e) => e.path) || Object.keys(err.fields || {});
    body = { message: uniqueMessage(fields), details: fields };
  } else if (err instanceof ForeignKeyConstraintError) {
    status = 409;
    body = { message: 'Related record does not exist or is still in use' };
  } else if (err instanceof ValidationError) {
    status = 422;
    body = { message: err.errors?.[0]?.message || 'Validation failed', details: err.errors?.map((e) => e.message) };
  } else if (err instanceof multer.MulterError) {
    status = 400;
    body = { message: err.code === 'LIMIT_FILE_SIZE' ? 'File is too large' : err.message };
  } else if (err instanceof MetaApiError) {
    status = 502;
    body = { message: `Meta API error: ${err.message}`, code: 'META_API', details: { code: err.code, subcode: err.subcode } };
  } else if (err?.type === 'entity.parse.failed') {
    status = 400;
    body = { message: 'Malformed JSON body' };
  }

  if (status >= 500) {
    (req.log || logger).error({ err }, 'Unhandled error');
    if (!config.isProd && !(err instanceof MetaApiError)) body.stack = err.stack;
  }

  res.status(status).json({ error: body });
}
