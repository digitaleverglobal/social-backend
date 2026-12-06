import { Channel } from '../models/index.js';
import { config } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { getPlatformService } from '../services/platformService.js';
import { listTemplates } from '../services/whatsappService.js';
import { invalidateChannelCache } from '../services/webhookService.js';
import { logger } from '../utils/logger.js';

const ALLOWED_META_KEYS = ['waba_id', 'page_id', 'graph_host', 'display_phone_number', 'username'];

function cleanMeta(meta = {}) {
  const out = {};
  for (const key of ALLOWED_META_KEYS) {
    if (meta[key] !== undefined && meta[key] !== '') out[key] = String(meta[key]).trim();
  }
  if (out.graph_host && !/^https:\/\/graph\.(facebook|instagram)\.com$/.test(out.graph_host)) {
    throw ApiError.badRequest('graph_host must be https://graph.facebook.com or https://graph.instagram.com');
  }
  return out;
}

async function getChannel(id) {
  const channel = await Channel.findByPk(id);
  if (!channel) throw ApiError.notFound('Channel not found');
  return channel;
}

export async function list(req, res) {
  const where = req.user.role === 'admin' ? {} : { status: 'active' };
  const channels = await Channel.findAll({ where, order: [['created_at', 'DESC']] });
  res.json({ data: channels });
}

export async function webhookInfo(_req, res) {
  res.json({
    data: {
      callback_url: config.publicUrl ? `${config.publicUrl}/webhook` : null,
      graph_api_version: config.meta.graphVersion,
      human_agent_tag: config.meta.humanAgentTag,
    },
  });
}

/** Verify the token works and (best effort) subscribe the asset to the app's webhooks. */
async function verifyAndSubscribe(channel) {
  const service = getPlatformService(channel.platform);
  const result = { verified: false, subscribed: false };
  try {
    const info = await service.verifyChannel(channel);
    result.verified = true;
    result.info = info;
    if (channel.platform === 'whatsapp' && info.display_phone_number) {
      channel.meta = { ...(channel.meta || {}), display_phone_number: info.display_phone_number };
    }
    if (channel.platform === 'instagram' && info.username) {
      channel.meta = { ...(channel.meta || {}), username: info.username };
    }
    const sub = await service.subscribeWebhooks(channel);
    result.subscribed = !sub?.skipped;
    if (sub?.skipped) result.subscribe_note = sub.reason;
    channel.status = channel.status === 'inactive' ? 'inactive' : 'active';
    channel.last_error = null;
  } catch (err) {
    logger.warn({ err: err.message, channelId: channel.id }, 'Channel verification failed');
    result.error = err.message;
    channel.status = 'error';
    channel.last_error = err.message;
  }
  await channel.save();
  return result;
}

export async function create(req, res) {
  const { platform, external_id: externalId, name, access_token: accessToken, meta } = req.body;
  const channel = Channel.build({
    platform,
    external_id: String(externalId).trim(),
    name,
    meta: cleanMeta(meta),
    created_by: req.user.id,
  });
  channel.setAccessToken(accessToken.trim());
  await channel.save();
  invalidateChannelCache();

  const check = req.body.skip_verify ? null : await verifyAndSubscribe(channel);
  res.status(201).json({ data: channel, check });
}

export async function update(req, res) {
  const channel = await getChannel(req.params.id);
  if (req.body.name !== undefined) channel.name = req.body.name;
  if (req.body.status !== undefined) channel.status = req.body.status;
  if (req.body.meta !== undefined) channel.meta = { ...(channel.meta || {}), ...cleanMeta(req.body.meta) };
  if (req.body.access_token) {
    channel.setAccessToken(req.body.access_token.trim());
    if (channel.status === 'error') channel.status = 'active';
  }
  await channel.save();
  invalidateChannelCache();
  res.json({ data: channel });
}

export async function test(req, res) {
  const channel = await getChannel(req.params.id);
  const check = await verifyAndSubscribe(channel);
  invalidateChannelCache();
  res.json({ data: channel, check });
}

export async function remove(req, res) {
  const channel = await getChannel(req.params.id);
  // Cascades to contacts → conversations → messages. Use status "inactive" to keep history.
  await channel.destroy();
  invalidateChannelCache();
  res.status(204).end();
}

export async function templates(req, res) {
  const channel = await getChannel(req.params.id);
  if (channel.platform !== 'whatsapp') throw ApiError.badRequest('Templates are only available for WhatsApp channels');
  if (!channel.meta?.waba_id) throw ApiError.badRequest('Set the WhatsApp Business Account ID (waba_id) on this channel');
  res.json({ data: await listTemplates(channel) });
}
