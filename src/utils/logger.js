import pino from 'pino';
import { config } from '../config/env.js';

/*
 * Production: one JSON object per line on stdout. PM2 writes it to log files (rotated by
 * pm2-logrotate); pipe through `npx pino-pretty` to read it. Development: pretty output.
 *
 * Secrets never reach the log: auth headers, cookies, tokens, passwords and the webhook
 * signature are censored wherever they appear (top level or one level deep).
 */
export const logger = pino({
  level: config.logLevel,
  base: { app: 'social-inbox-api', env: config.env },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-hub-signature-256"]',
      'res.headers["set-cookie"]',
      'password',
      'access_token',
      'accessToken',
      'refreshToken',
      'token',
      '*.password',
      '*.password_hash',
      '*.current_password',
      '*.access_token',
      '*.accessToken',
      '*.refreshToken',
      '*.refresh_token',
      '*.token',
      '*.token_hash',
    ],
    censor: '[redacted]',
  },
  ...(!config.logPretty
    ? {}
    : { transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname,app,env' } } }),
});
