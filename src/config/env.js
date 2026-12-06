import 'dotenv/config';
import path from 'node:path';

const required = [
  'DB_HOST',
  'DB_NAME',
  'DB_USER',
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'ENCRYPTION_KEY',
  'META_APP_SECRET',
  'META_VERIFY_TOKEN',
  'GRAPH_API_VERSION',
  'CLIENT_URL',
];

const missing = required.filter((key) => !process.env[key]);
if (missing.length) {
  throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
}

if (!/^[0-9a-fA-F]{64}$/.test(process.env.ENCRYPTION_KEY)) {
  throw new Error('ENCRYPTION_KEY must be 64 hex characters (32 bytes). Run `npm run gen:keys`.');
}

if (!/^v\d+\.\d+$/.test(process.env.GRAPH_API_VERSION)) {
  throw new Error('GRAPH_API_VERSION must look like "v21.0"');
}

const bool = (v, def = false) => (v === undefined || v === '' ? def : ['1', 'true', 'yes'].includes(String(v).toLowerCase()));
const env = process.env.NODE_ENV || 'development';

export const config = Object.freeze({
  env,
  isProd: env === 'production',
  port: Number(process.env.PORT || 5000),
  clientUrls: process.env.CLIENT_URL.split(',').map((s) => s.trim()).filter(Boolean),
  publicUrl: (process.env.PUBLIC_URL || '').replace(/\/$/, ''),
  trustProxy: Number(process.env.TRUST_PROXY || 0),
  logLevel: process.env.LOG_LEVEL || 'info',
  // Human-readable logs (pino-pretty). Default: on in development, off (JSON) in production.
  logPretty: bool(process.env.LOG_PRETTY, env !== 'production'),
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET,
    refreshSecret: process.env.JWT_REFRESH_SECRET,
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
    refreshExpiresDays: Number(process.env.JWT_REFRESH_EXPIRES_DAYS || 7),
    // A just-rotated refresh token reused within this window is treated as a concurrent
    // refresh (multiple tabs), not as token theft.
    refreshReuseGraceMs: Number(process.env.JWT_REFRESH_REUSE_GRACE_SECONDS || 30) * 1000,
  },
  allowRegistration: bool(process.env.ALLOW_REGISTRATION),
  cookie: {
    secure: bool(process.env.COOKIE_SECURE, env === 'production'),
    sameSite: (process.env.COOKIE_SAMESITE || 'lax').toLowerCase(),
  },
  encryptionKey: Buffer.from(process.env.ENCRYPTION_KEY, 'hex'),
  meta: {
    appSecret: process.env.META_APP_SECRET,
    // All secrets accepted for X-Hub-Signature-256 (Meta app + optional Instagram app)
    appSecrets: [process.env.META_APP_SECRET, process.env.META_INSTAGRAM_APP_SECRET].filter(Boolean),
    verifyToken: process.env.META_VERIFY_TOKEN,
    graphVersion: process.env.GRAPH_API_VERSION,
    // Override only for testing against a mock server or routing through a proxy
    graphHost: (process.env.META_GRAPH_HOST || 'https://graph.facebook.com').replace(/\/$/, ''),
    humanAgentTag: bool(process.env.META_HUMAN_AGENT_TAG),
  },
  uploads: {
    dir: path.resolve(process.env.UPLOAD_DIR || 'uploads'),
    maxBytes: Number(process.env.MAX_UPLOAD_MB || 25) * 1024 * 1024,
  },
  // webhook_logs hold full customer payloads (PII): keep them only as long as needed for
  // debugging/replay. 0 = keep forever.
  webhookLogRetentionDays: Number(process.env.WEBHOOK_LOG_RETENTION_DAYS ?? 30),
});

/*
 * Production guard rails. Problems that make the deployment insecure stop the process;
 * softer ones are returned as warnings for server.js to log at startup.
 */
export function checkProductionConfig() {
  const errors = [];
  const warnings = [];
  if (!config.isProd) return { errors, warnings };

  const weak = (v) => !v || v.length < 32 || /change-me/i.test(v);
  if (weak(process.env.JWT_ACCESS_SECRET)) errors.push('JWT_ACCESS_SECRET is missing, a placeholder or shorter than 32 chars');
  if (weak(process.env.JWT_REFRESH_SECRET)) errors.push('JWT_REFRESH_SECRET is missing, a placeholder or shorter than 32 chars');
  if (process.env.JWT_ACCESS_SECRET === process.env.JWT_REFRESH_SECRET) errors.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ');
  if (/^0+$/.test(process.env.ENCRYPTION_KEY)) errors.push('ENCRYPTION_KEY is the all-zero placeholder');
  if (/your-meta-app-secret|^$/.test(config.meta.appSecret)) errors.push('META_APP_SECRET is a placeholder');
  if (/a-random-string/.test(config.meta.verifyToken) || config.meta.verifyToken.length < 16) {
    errors.push('META_VERIFY_TOKEN is a placeholder or shorter than 16 chars');
  }
  if (!config.publicUrl.startsWith('https://')) errors.push('PUBLIC_URL must be the https:// URL of this API');
  if (config.clientUrls.some((u) => !u.startsWith('https://'))) errors.push('CLIENT_URL must use https:// origins');
  if (!config.cookie.secure) errors.push('COOKIE_SECURE must be true in production');

  if (!config.trustProxy) warnings.push('TRUST_PROXY=0: behind Nginx set TRUST_PROXY=1, or rate limits and logs see one IP');
  if (config.allowRegistration) warnings.push('ALLOW_REGISTRATION=true: anyone can create an agent account');
  if (process.env.META_GRAPH_HOST) warnings.push(`META_GRAPH_HOST is set (${config.meta.graphHost}): Graph calls do not go to Meta`);
  if (config.logLevel === 'debug' || config.logLevel === 'trace') warnings.push(`LOG_LEVEL=${config.logLevel} is verbose for production`);
  return { errors, warnings };
}
