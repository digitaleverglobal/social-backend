import { Channel, WebhookLog } from '../models/index.js';
import * as inbox from './inboxService.js';
import { logger } from '../utils/logger.js';
import { describeMetaError } from '../utils/metaErrors.js';

// Echoes of messages we sent from the panel can arrive before the Send API response
// stores their mid. Delaying echo processing lets the dedupe check see that mid.
const ECHO_DELAY_MS = 5000;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

const channelCache = new Map(); // `${platform}:${externalId}` -> { channel, at }
const CACHE_TTL = 60 * 1000;

async function findChannel(platform, externalId) {
  if (!externalId) return null;
  const key = `${platform}:${externalId}`;
  const hit = channelCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.channel;
  const channel = await Channel.findOne({ where: { platform, external_id: String(externalId) } });
  channelCache.set(key, { channel, at: Date.now() });
  return channel;
}

export function invalidateChannelCache() {
  channelCache.clear();
}

/**
 * Entry point: called after the 200 has already been sent to Meta.
 * Pass an existing `log` to replay a stored payload (idempotency makes replays safe).
 */
export async function processWebhook(payload, { log } = {}) {
  const entry = log || (await WebhookLog.create({ object_type: payload?.object || null, payload, signature_valid: true }));
  const errors = [];
  const ctx = {
    // Run one event in isolation so a bad event doesn't block the rest of the batch
    run: async (fn) => {
      try {
        await fn();
      } catch (err) {
        errors.push(err.stack || String(err));
        logger.error({ err, logId: entry.id }, 'Webhook event processing failed');
      }
    },
    // Not an exception, but the event could not be stored (e.g. channel not connected yet)
    fail: (message) => {
      errors.push(message);
      logger.warn({ logId: entry.id }, message);
    },
  };

  switch (payload?.object) {
    case 'page':
      await handleMessagingObject(payload, 'messenger', ctx);
      break;
    case 'instagram':
      await handleMessagingObject(payload, 'instagram', ctx);
      break;
    case 'whatsapp_business_account':
      await handleWhatsApp(payload, ctx);
      break;
    default:
      ctx.fail(`Unsupported webhook object: ${payload?.object}`);
  }

  const unique = [...new Set(errors)];
  await entry.update({ processed: unique.length === 0, error: unique.length ? unique.join('\n\n').slice(0, 60000) : null });
  return entry;
}

/* ------------------------------------------------------------------ */
/* Messenger + Instagram (same Messenger Platform event shape)         */
/* ------------------------------------------------------------------ */

function parseAttachment(att) {
  const p = att.payload || {};
  switch (att.type) {
    case 'image':
      if (p.sticker_id) return { type: 'sticker', media: { url: p.url }, metadata: { sticker_id: p.sticker_id } };
      return { type: 'image', media: { url: p.url } };
    case 'animated_image':
      return { type: 'image', media: { url: p.url } };
    case 'video':
    case 'ig_reel':
    case 'reel':
      return { type: 'video', media: { url: p.url }, metadata: att.type === 'video' ? null : { kind: att.type, title: p.title } };
    case 'audio':
      return { type: 'audio', media: { url: p.url } };
    case 'file':
      return { type: 'file', media: { url: p.url } };
    case 'story_mention':
      return { type: 'image', media: { url: p.url }, metadata: { kind: 'story_mention' } };
    case 'like_heart':
      return { type: 'sticker', content: '❤️' };
    case 'location':
      return {
        type: 'location',
        metadata: { latitude: p.coordinates?.lat, longitude: p.coordinates?.long, name: att.title },
      };
    case 'fallback':
    case 'share':
    case 'template':
    default:
      return {
        type: 'unsupported',
        content: att.title || p.title || null,
        metadata: { kind: att.type, url: p.url || att.url || null },
      };
  }
}

/** One Messenger message can carry text + several attachments → one row per part. */
function parseMetaMessage(msg) {
  const attachments = msg.attachments || [];
  const base = msg.reply_to?.mid ? { reply_to: msg.reply_to.mid } : {};
  if (!attachments.length) {
    if (msg.text) return [{ type: 'text', content: msg.text, metadata: Object.keys(base).length ? base : null }];
    return [{ type: 'unsupported', content: null, metadata: { ...base, kind: msg.is_unsupported ? 'unsupported' : 'unknown' } }];
  }
  return attachments.map((att, i) => {
    const part = parseAttachment(att);
    return {
      ...part,
      content: i === 0 && msg.text ? msg.text : part.content,
      metadata: { ...base, ...(part.metadata || {}) },
    };
  });
}

async function handleMessagingObject(payload, platform, { run, fail }) {
  for (const entry of payload.entry || []) {
    // entry.id = Page id (Messenger) or IG professional account id (Instagram)
    const channel = await findChannel(platform, entry.id);
    if (!channel) {
      fail(`No connected ${platform} channel with external_id "${entry.id}". Connect it in Channels, then replay this log.`);
      continue;
    }
    if (channel.status === 'inactive') continue;

    for (const event of entry.messaging || []) {
      await run(() => handleMessagingEvent(channel, event));
    }
  }
}

async function handleMessagingEvent(channel, event) {
  const { platform } = channel;

  if (event.message) {
    const msg = event.message;
    if (msg.is_deleted) return inbox.markDeleted(msg.mid);

    const isEcho = Boolean(msg.is_echo);
    const platformUserId = isEcho ? event.recipient?.id : event.sender?.id;
    if (!platformUserId) return null;
    if (isEcho) await delay(ECHO_DELAY_MS);

    const parts = parseMetaMessage(msg);
    for (const [i, part] of parts.entries()) {
      await inbox.ingestMessage({
        channel,
        direction: isEcho ? 'out' : 'in',
        contact: { platformUserId },
        message: {
          platformMessageId: i === 0 ? msg.mid : `${msg.mid}:${i}`,
          type: part.type,
          content: part.content,
          media: part.media,
          metadata: part.metadata && Object.keys(part.metadata).length ? part.metadata : null,
          timestamp: event.timestamp,
        },
      });
    }
    return null;
  }

  if (event.postback) {
    return inbox.ingestMessage({
      channel,
      contact: { platformUserId: event.sender.id },
      message: {
        platformMessageId: event.postback.mid || `postback:${event.sender.id}:${event.timestamp}`,
        type: 'text',
        content: event.postback.title || event.postback.payload,
        metadata: { postback: event.postback.payload },
        timestamp: event.timestamp,
      },
    });
  }

  if (event.delivery) {
    for (const mid of event.delivery.mids || []) {
      await inbox.applyStatus({ platformMessageId: mid, status: 'delivered' });
    }
    if (event.delivery.watermark) {
      await inbox.applyWatermark({
        channel,
        platformUserId: event.sender.id,
        watermark: event.delivery.watermark,
        status: 'delivered',
      });
    }
    return null;
  }

  if (event.read) {
    if (platform === 'instagram' && event.read.mid) return inbox.applyReadUpTo(event.read.mid);
    if (event.read.watermark) {
      return inbox.applyWatermark({
        channel,
        platformUserId: event.sender.id,
        watermark: event.read.watermark,
        status: 'read',
      });
    }
    return null;
  }

  if (event.reaction) {
    return inbox.applyReaction({
      platformMessageId: event.reaction.mid,
      emoji: event.reaction.action === 'unreact' ? null : event.reaction.emoji || event.reaction.reaction,
    });
  }

  logger.debug({ keys: Object.keys(event) }, 'Ignored messaging event');
  return null;
}

/* ------------------------------------------------------------------ */
/* WhatsApp Cloud API                                                  */
/* ------------------------------------------------------------------ */

function parseWhatsAppMessage(m) {
  const metadata = {};
  if (m.context?.id) metadata.reply_to = m.context.id;
  const media = (key) => ({ waMediaId: m[key]?.id, mimeType: m[key]?.mime_type });

  switch (m.type) {
    case 'text':
      return { type: 'text', content: m.text?.body };
    case 'image':
      return { type: 'image', content: m.image?.caption, media: media('image'), metadata };
    case 'video':
      return { type: 'video', content: m.video?.caption, media: media('video'), metadata };
    case 'audio':
      return { type: 'audio', media: media('audio'), metadata: { ...metadata, voice: Boolean(m.audio?.voice) } };
    case 'document':
      return {
        type: 'file',
        content: m.document?.caption,
        media: media('document'),
        metadata: { ...metadata, filename: m.document?.filename },
      };
    case 'sticker':
      return { type: 'sticker', media: media('sticker'), metadata: { ...metadata, animated: m.sticker?.animated } };
    case 'location':
      return {
        type: 'location',
        content: m.location?.name || m.location?.address || null,
        metadata: {
          ...metadata,
          latitude: m.location?.latitude,
          longitude: m.location?.longitude,
          name: m.location?.name,
          address: m.location?.address,
        },
      };
    case 'button':
      return { type: 'text', content: m.button?.text, metadata: { ...metadata, button_payload: m.button?.payload } };
    case 'interactive': {
      const reply = m.interactive?.button_reply || m.interactive?.list_reply;
      return { type: 'text', content: reply?.title, metadata: { ...metadata, interactive_id: reply?.id } };
    }
    case 'contacts':
      return {
        type: 'unsupported',
        content: (m.contacts || []).map((c) => c.name?.formatted_name).filter(Boolean).join(', ') || null,
        metadata: { ...metadata, kind: 'contacts', contacts: m.contacts },
      };
    default:
      return { type: 'unsupported', metadata: { ...metadata, kind: m.type, errors: m.errors } };
  }
}

async function handleWhatsApp(payload, { run, fail }) {
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      if (change.field !== 'messages') continue;
      const value = change.value || {};
      const channel = await findChannel('whatsapp', value.metadata?.phone_number_id);
      if (!channel) {
        fail(
          `No connected whatsapp channel with phone_number_id "${value.metadata?.phone_number_id}". Connect it in Channels, then replay this log.`,
        );
        continue;
      }
      if (channel.status === 'inactive') continue;

      const names = Object.fromEntries((value.contacts || []).map((c) => [c.wa_id, c.profile?.name]));

      for (const m of value.messages || []) {
        await run(async () => {
          if (m.type === 'reaction') {
            return inbox.applyReaction({ platformMessageId: m.reaction?.message_id, emoji: m.reaction?.emoji || null });
          }
          const parsed = parseWhatsAppMessage(m);
          return inbox.ingestMessage({
            channel,
            contact: { platformUserId: m.from, name: names[m.from], phone: `+${m.from}` },
            message: {
              platformMessageId: m.id,
              type: parsed.type,
              content: parsed.content,
              media: parsed.media,
              metadata: parsed.metadata && Object.keys(parsed.metadata).length ? parsed.metadata : null,
              timestamp: Number(m.timestamp) * 1000,
            },
          });
        });
      }

      for (const s of value.statuses || []) {
        await run(() => {
          const err = s.errors?.[0];
          return inbox.applyStatus({
            platformMessageId: s.id,
            status: s.status,
            error: err
              ? describeMetaError({ code: err.code, message: err.error_data?.details || err.message || err.title }, 'whatsapp')
              : null,
          });
        });
      }
    }
  }
}
