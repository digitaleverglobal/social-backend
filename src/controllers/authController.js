import bcrypt from 'bcrypt';
import { User } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { config } from '../config/env.js';
import {
  REFRESH_COOKIE,
  signAccessToken,
  issueRefreshToken,
  rotateRefreshToken,
  revokeRefreshToken,
  revokeAllForUser,
  setRefreshCookie,
  clearRefreshCookie,
} from '../services/tokenService.js';

// Compared against when the email is unknown, so both paths spend the same bcrypt time
// and response timing does not reveal which emails have accounts.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

export async function login(req, res) {
  const email = req.body.email.toLowerCase();
  const user = await User.findOne({ where: { email } });
  const ok = user ? await user.checkPassword(req.body.password) : await bcrypt.compare(req.body.password, DUMMY_HASH);
  // Same message for unknown email / wrong password to avoid account enumeration
  if (!user || !ok) {
    req.log.warn({ event: 'auth.login_failed', email, ip: req.ip, known: Boolean(user) }, 'Login failed');
    throw ApiError.unauthorized('Invalid email or password');
  }
  if (!user.is_active) {
    req.log.warn({ event: 'auth.login_disabled', userId: user.id, ip: req.ip }, 'Login by disabled account');
    throw ApiError.forbidden('This account has been disabled');
  }
  req.log.info({ event: 'auth.login', userId: user.id, ip: req.ip }, 'Login');

  const refresh = await issueRefreshToken(user, req);
  setRefreshCookie(res, refresh);
  await user.update({ last_seen_at: new Date() });
  res.json({ accessToken: signAccessToken(user), user });
}

/** Public sign-up. Disabled unless ALLOW_REGISTRATION=true; always creates an agent. */
export async function register(req, res) {
  if (!config.allowRegistration) throw ApiError.forbidden('Registration is disabled. Ask an admin to create your account.');
  const { name, email, password } = req.body;
  if (await User.findOne({ where: { email: email.toLowerCase() } })) throw ApiError.conflict('Email is already registered');

  const user = await User.create({ name, email, password, role: 'agent' });
  const refreshToken = await issueRefreshToken(user, req);
  setRefreshCookie(res, refreshToken);
  res.status(201).json({ accessToken: signAccessToken(user), user });
}

export async function refresh(req, res) {
  try {
    const { user, accessToken, refresh: next } = await rotateRefreshToken(req.cookies?.[REFRESH_COOKIE], req);
    setRefreshCookie(res, next);
    res.json({ accessToken, user });
  } catch (err) {
    // On a concurrent-refresh race, the browser already holds a newer valid cookie: keep it.
    if (err.code !== 'REFRESH_ROTATED') clearRefreshCookie(res);
    throw err;
  }
}

export async function logout(req, res) {
  await revokeRefreshToken(req.cookies?.[REFRESH_COOKIE]);
  clearRefreshCookie(res);
  res.status(204).end();
}

export async function me(req, res) {
  res.json({ user: req.user });
}

export async function updateProfile(req, res) {
  const { name, current_password: currentPassword, password } = req.body;
  if (password) {
    if (!currentPassword || !(await req.user.checkPassword(currentPassword))) {
      throw ApiError.badRequest('Current password is incorrect');
    }
    req.user.password = password;
  }
  if (name) req.user.name = name;
  await req.user.save();
  if (password) {
    // A changed password signs out every other session; this one gets a fresh refresh token
    await revokeAllForUser(req.user.id);
    setRefreshCookie(res, await issueRefreshToken(req.user, req));
    req.log.info({ event: 'auth.password_changed', userId: req.user.id, ip: req.ip }, 'Password changed');
  }
  res.json({ user: req.user });
}
