import crypto from 'node:crypto';
import { config } from '../config/env.js';
import { verifySignature } from '../services/metaService.js';
import { processWebhook } from '../services/webhookService.js';
import { logger } from '../utils/logger.js';

const safeEqual = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a ?? '')).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

/** GET /webhook — Meta subscription handshake. */
export function verify(req, res) {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && safeEqual(token, config.meta.verifyToken)) {
    logger.info('Webhook verified by Meta');
    return res.status(200).type('text/plain').send(String(challenge));
  }
  (req.log || logger).warn({ mode, ip: req.ip }, 'Webhook verification failed');
  return res.sendStatus(403);
}

/**
 * POST /webhook — req.body is the raw Buffer (express.raw) so the HMAC is
 * computed over the exact bytes Meta signed. Ack with 200 immediately, then process.
 */
export function receive(req, res) {
  const signature = req.get('x-hub-signature-256');
  if (!verifySignature(req.body, signature)) {
    (req.log || logger).warn({ ip: req.ip, bytes: req.body?.length }, 'Rejected webhook with invalid X-Hub-Signature-256');
    return res.sendStatus(401);
  }

  let payload;
  try {
    payload = JSON.parse(req.body.toString('utf8'));
  } catch {
    return res.sendStatus(400);
  }

  res.sendStatus(200);

  setImmediate(() => {
    processWebhook(payload).catch((err) => logger.error({ err }, 'Webhook processing crashed'));
  });
  return undefined;
}
