import jwt from 'jsonwebtoken';
import { Op } from 'sequelize';
import { config } from '../config/env.js';
import { RefreshToken, User } from '../models/index.js';
import { randomToken, sha256 } from '../utils/crypto.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';

export const REFRESH_COOKIE = 'si_refresh';

export function signAccessToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, config.jwt.accessSecret, {
    expiresIn: config.jwt.accessExpiresIn,
    issuer: 'social-inbox',
  });
}

export function verifyAccessToken(token) {
  return jwt.verify(token, config.jwt.accessSecret, { issuer: 'social-inbox' });
}

/**
 * Refresh tokens are opaque random strings signed into a JWT (so they can't be forged
 * or guessed) and stored hashed in DB so they can be rotated and revoked.
 */
export async function issueRefreshToken(user, req) {
  const jti = randomToken(32);
  const expiresAt = new Date(Date.now() + config.jwt.refreshExpiresDays * 86400000);
  const token = jwt.sign({ sub: user.id, jti }, config.jwt.refreshSecret, {
    expiresIn: `${config.jwt.refreshExpiresDays}d`,
    issuer: 'social-inbox',
  });
  await RefreshToken.create({
    user_id: user.id,
    token_hash: sha256(token),
    expires_at: expiresAt,
    user_agent: req?.get?.('user-agent')?.slice(0, 255) || null,
    ip: req?.ip || null,
  });
  return { token, expiresAt };
}

/** Validate + rotate a refresh token. Reuse of a revoked token revokes the whole family. */
export async function rotateRefreshToken(token, req) {
  if (!token) throw ApiError.unauthorized('Missing refresh token');
  try {
    jwt.verify(token, config.jwt.refreshSecret, { issuer: 'social-inbox' });
  } catch {
    throw ApiError.unauthorized('Invalid refresh token');
  }

  const record = await RefreshToken.findOne({ where: { token_hash: sha256(token) } });
  if (!record) throw ApiError.unauthorized('Invalid refresh token');

  if (record.revoked_at) {
    // Another tab/request rotated this token a moment ago (concurrent refresh): not theft.
    // The browser already holds the newer cookie, so the client just retries.
    const sinceRevoked = Date.now() - new Date(record.revoked_at).getTime();
    if (sinceRevoked < config.jwt.refreshReuseGraceMs) {
      throw ApiError.unauthorized('Refresh token was just rotated by another request', { code: 'REFRESH_ROTATED' });
    }
    logger.warn({ event: 'auth.refresh_reuse', userId: record.user_id, ip: req?.ip }, 'Refresh token reuse detected — revoking all sessions');
    await revokeAllForUser(record.user_id);
    throw ApiError.unauthorized('Refresh token reuse detected');
  }
  if (new Date(record.expires_at) <= new Date()) throw ApiError.unauthorized('Refresh token expired');

  const user = await User.findByPk(record.user_id);
  if (!user || !user.is_active) throw ApiError.unauthorized('Account disabled');

  await record.update({ revoked_at: new Date() });
  const next = await issueRefreshToken(user, req);
  return { user, accessToken: signAccessToken(user), refresh: next };
}

export async function revokeRefreshToken(token) {
  if (!token) return;
  await RefreshToken.update({ revoked_at: new Date() }, { where: { token_hash: sha256(token), revoked_at: null } });
}

export async function revokeAllForUser(userId) {
  await RefreshToken.update({ revoked_at: new Date() }, { where: { user_id: userId, revoked_at: null } });
}

export async function purgeExpiredTokens() {
  await RefreshToken.destroy({ where: { expires_at: { [Op.lt]: new Date() } } });
}

const cookieOptions = () => ({
  httpOnly: true,
  secure: config.cookie.secure,
  sameSite: config.cookie.sameSite,
  path: '/api/auth',
});

export function setRefreshCookie(res, { token, expiresAt }) {
  res.cookie(REFRESH_COOKIE, token, { ...cookieOptions(), expires: expiresAt });
}

export function clearRefreshCookie(res) {
  res.clearCookie(REFRESH_COOKIE, cookieOptions());
}
