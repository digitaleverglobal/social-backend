import { config } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * CSRF defence in depth for endpoints that act on the refresh cookie. SameSite already
 * stops most cross-site posts; this also rejects any browser request whose Origin is not
 * one of CLIENT_URL. Requests without an Origin header (curl, Postman, server-to-server)
 * carry no ambient browser cookie risk and are allowed.
 */
export function requireTrustedOrigin(req, _res, next) {
  const origin = req.get('origin');
  if (!origin || config.clientUrls.includes(origin)) return next();
  return next(ApiError.forbidden('Origin not allowed', { code: 'BAD_ORIGIN' }));
}
