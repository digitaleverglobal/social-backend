import rateLimit from 'express-rate-limit';
import { logger } from '../utils/logger.js';
import { verifyAccessToken } from '../services/tokenService.js';

/*
 * Counters live in process memory. That is correct for the recommended single PM2
 * instance (Socket.IO rooms are in memory too). If you ever run several instances,
 * move these to a shared store (rate-limit-redis) or limits multiply per process.
 * Client IPs come from req.ip, so TRUST_PROXY must match your proxy chain (1 behind Nginx).
 */
const message = { error: { message: 'Too many requests, please try again later.', code: 'RATE_LIMITED' } };
const base = { standardHeaders: 'draft-7', legacyHeaders: false, message };

const onLimit = (name) => (req, res, _next, options) => {
  (req.log || logger).warn({ limiter: name, ip: req.ip, path: req.originalUrl }, 'Rate limit hit');
  res.status(options.statusCode).json(options.message);
};

/**
 * Key per signed-in user when the request carries a valid access token, otherwise per IP.
 * A team behind one office NAT shares an IP and would otherwise share one budget.
 */
const userOrIp = (req) => {
  const [scheme, token] = (req.get('authorization') || '').split(' ');
  if (scheme === 'Bearer' && token) {
    try {
      return `user:${verifyAccessToken(token).sub}`;
    } catch {
      /* invalid token: fall back to the IP */
    }
  }
  return `ip:${req.ip}`;
};

/** Whole API. Generous: Socket.IO carries the live traffic, REST is mostly page loads. */
export const apiLimiter = rateLimit({ ...base, windowMs: 60 * 1000, limit: 300, keyGenerator: userOrIp, handler: onLimit('api') });

/** Login / register / refresh, per IP. Only failures count. */
export const authLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true,
  handler: onLimit('auth'),
});

/**
 * Failed logins per account, whatever the IP: stops a distributed guess against one
 * mailbox. Runs after validation, so req.body.email is a valid address.
 */
export const loginAccountLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `acct:${String(req.body?.email || '').toLowerCase()}`,
  handler: onLimit('login-account'),
});

/** Sending messages / templates / uploads, per user. Protects Meta rate limits and disk. */
export const sendLimiter = rateLimit({
  ...base,
  windowMs: 60 * 1000,
  limit: 60,
  keyGenerator: (req) => `user:${req.user?.id}`,
  handler: onLimit('send'),
});

/**
 * Webhook, per IP: only requests that fail the signature check count, so Meta's real
 * traffic (signed) is never throttled while junk posts get cut off.
 */
export const webhookLimiter = rateLimit({
  ...base,
  windowMs: 60 * 1000,
  limit: 30,
  requestWasSuccessful: (_req, res) => res.statusCode < 400,
  skipSuccessfulRequests: true,
  handler: onLimit('webhook'),
});
