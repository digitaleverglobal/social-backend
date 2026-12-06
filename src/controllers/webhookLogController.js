import { WebhookLog } from '../models/index.js';
import { processWebhook } from '../services/webhookService.js';
import { ApiError } from '../utils/ApiError.js';

/** GET /api/webhook-logs?processed=true|false&object_type=page|instagram|whatsapp_business_account&page&limit */
export async function list(req, res) {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const where = {};
  if (req.query.processed !== undefined) where.processed = req.query.processed === 'true';
  if (req.query.object_type) where.object_type = req.query.object_type;

  const { rows, count } = await WebhookLog.findAndCountAll({
    where,
    order: [['id', 'DESC']],
    limit,
    offset: (page - 1) * limit,
  });
  res.json({ data: rows, meta: { page, limit, total: count, hasMore: page * limit < count } });
}

export async function show(req, res) {
  const log = await WebhookLog.findByPk(req.params.id);
  if (!log) throw ApiError.notFound('Webhook log not found');
  res.json({ data: log });
}

/**
 * Re-run a stored payload, e.g. after connecting a channel that was missing.
 * Safe to repeat: messages are deduplicated by platform_message_id.
 */
export async function replay(req, res) {
  const log = await WebhookLog.findByPk(req.params.id);
  if (!log) throw ApiError.notFound('Webhook log not found');
  await processWebhook(log.payload, { log });
  await log.reload();
  res.json({ data: log });
}
