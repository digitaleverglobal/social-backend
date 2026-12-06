import { Op, UniqueConstraintError } from 'sequelize';
import { sequelize, Contact, Conversation, Message } from '../models/index.js';
import { getConversationFull } from './conversationService.js';
import { persistInboundMedia } from './mediaService.js';
import { getPlatformService } from './platformService.js';
import { emitToConversation, emitConversationUpdated } from '../sockets/emitter.js';
import { previewFor, shouldApplyStatus } from '../utils/messageHelpers.js';
import { logger } from '../utils/logger.js';

async function findOrCreateSafe(Model, where, defaults) {
  try {
    const [row, created] = await Model.findOrCreate({ where, defaults: { ...where, ...defaults } });
    return [row, created];
  } catch (err) {
    // Two webhooks racing to create the same row: the unique index wins, re-read it.
    if (err instanceof UniqueConstraintError) return [await Model.findOne({ where }), false];
    throw err;
  }
}

export function serializeMessage(message, sender) {
  const json = message.toJSON ? message.toJSON() : message;
  if (sender) json.sender = { id: sender.id, name: sender.name };
  return json;
}

/**
 * Store an inbound (or echoed outbound) platform message — idempotent on platform_message_id.
 *
 * @param {object} p
 * @param {import('sequelize').Model} p.channel
 * @param {{ platformUserId: string, name?: string, phone?: string }} p.contact
 * @param {{ platformMessageId: string, type: string, content?: string, metadata?: object,
 *           media?: { url?: string, waMediaId?: string, mimeType?: string }, timestamp?: number }} p.message
 * @param {'in'|'out'} [p.direction]
 */
export async function ingestMessage({ channel, contact: contactData, message: data, direction = 'in' }) {
  if (data.platformMessageId) {
    const exists = await Message.findOne({ where: { platform_message_id: data.platformMessageId }, attributes: ['id'] });
    if (exists) return null;
  }

  const [contact, contactCreated] = await findOrCreateSafe(
    Contact,
    { channel_id: channel.id, platform_user_id: contactData.platformUserId },
    { platform: channel.platform, name: contactData.name || null, phone: contactData.phone || null },
  );
  if (!contactCreated && contactData.name && contact.name !== contactData.name) {
    await contact.update({ name: contactData.name });
  }

  const [conversation] = await findOrCreateSafe(
    Conversation,
    { channel_id: channel.id, contact_id: contact.id },
    { platform: channel.platform, status: 'open' },
  );

  const sentAt = data.timestamp ? new Date(data.timestamp) : new Date();
  let message;
  try {
    message = await Message.create({
      conversation_id: conversation.id,
      direction,
      type: data.type,
      content: data.content || null,
      media_url: data.media?.url && !data.media.waMediaId ? data.media.url : null,
      media_mime: data.media?.mimeType || null,
      metadata: data.metadata || null,
      platform_message_id: data.platformMessageId || null,
      status: direction === 'in' ? 'received' : 'sent',
      sent_at: sentAt,
    });
  } catch (err) {
    if (err instanceof UniqueConstraintError) return null; // duplicate delivery
    throw err;
  }

  const preview = previewFor(data.type, data.content);
  const isNewer = !conversation.last_message_at || sentAt >= new Date(conversation.last_message_at);
  const updates = isNewer
    ? { last_message_at: sentAt, last_message_preview: preview, last_message_direction: direction }
    : {};

  // A reply sent from Meta Business Suite / the Page inbox also counts as the first response
  if (direction === 'out' && !conversation.first_response_at && conversation.first_inbound_at) {
    updates.first_response_at = sentAt;
  }

  if (direction === 'in') {
    updates.last_inbound_at =
      !conversation.last_inbound_at || sentAt > new Date(conversation.last_inbound_at) ? sentAt : conversation.last_inbound_at;
    if (!conversation.first_inbound_at) updates.first_inbound_at = sentAt;
    if (conversation.status === 'resolved') {
      updates.status = 'open';
      updates.resolved_at = null;
    }
    updates.unread_count = sequelize.literal('unread_count + 1');
  }
  if (Object.keys(updates).length) await Conversation.update(updates, { where: { id: conversation.id } });

  const conversationJson = await getConversationFull(conversation.id);
  emitToConversation(conversationJson, 'message:new', { message: serializeMessage(message), conversation: conversationJson });

  if (data.media && (data.media.url || data.media.waMediaId)) {
    downloadMediaInBackground(channel, message, conversationJson, data.media);
  }
  if (contactCreated && channel.platform !== 'whatsapp') {
    refreshProfileInBackground(channel, contact, conversation.id);
  }

  return message;
}

function downloadMediaInBackground(channel, message, conversationJson, media) {
  persistInboundMedia(channel, media)
    .then(async (stored) => {
      if (!stored) return;
      await message.update({ media_url: stored.mediaUrl, media_mime: stored.mime });
      emitToConversation(conversationJson, 'message:updated', serializeMessage(message));
    })
    .catch((err) => logger.warn({ err: err.message, messageId: message.id }, 'Failed to persist inbound media'));
}

function refreshProfileInBackground(channel, contact, conversationId) {
  getPlatformService(channel.platform)
    .getProfile(channel, contact.platform_user_id)
    .then(async (profile) => {
      await contact.update({ ...profile, profile_fetched_at: new Date() });
      emitConversationUpdated(await getConversationFull(conversationId));
    })
    .catch((err) => logger.debug({ err: err.message, contactId: contact.id }, 'Profile lookup failed'));
}

// Meta can deliver a follow-up event (delete, reaction, status) before the event that
// creates the message has been stored. Retry once after a short delay before giving up.
const RETRY_DELAY_MS = 4000;
async function findByPlatformIdOrRetry(platformMessageId, retry, retryFn) {
  const message = await Message.findOne({ where: { platform_message_id: platformMessageId } });
  if (!message && retry) setTimeout(() => retryFn().catch(() => {}), RETRY_DELAY_MS);
  return message;
}

async function emitMessageUpdate(message) {
  const conversation = await Conversation.findByPk(message.conversation_id, { attributes: ['id', 'assigned_to'] });
  if (conversation) emitToConversation(conversation, 'message:updated', serializeMessage(message));
}

/** Apply a delivery/read/failed status to one outgoing message (by platform id). */
export async function applyStatus({ platformMessageId, status, error }, { retry = true } = {}) {
  // The status webhook can also beat the Send API response that stores our platform id.
  const message = await findByPlatformIdOrRetry(platformMessageId, retry, () =>
    applyStatus({ platformMessageId, status, error }, { retry: false }),
  );
  if (!message) return;
  if (message.direction !== 'out' || !shouldApplyStatus(message.status, status)) return;
  await message.update({ status, error: error || message.error });
  await emitMessageUpdate(message);
}

/**
 * Messenger-style watermark: every outgoing message sent before `watermark` (ms)
 * in this contact's conversation reaches `status`.
 */
export async function applyWatermark({ channel, platformUserId, watermark, status }) {
  const contact = await Contact.findOne({ where: { channel_id: channel.id, platform_user_id: platformUserId } });
  if (!contact) return;
  const conversation = await Conversation.findOne({ where: { channel_id: channel.id, contact_id: contact.id } });
  if (!conversation) return;

  const lowerStatuses = status === 'read' ? ['sent', 'delivered'] : ['sent'];
  const where = {
    conversation_id: conversation.id,
    direction: 'out',
    status: { [Op.in]: lowerStatuses },
    sent_at: { [Op.lte]: new Date(Number(watermark) + 1000) },
  };
  const rows = await Message.findAll({ where, attributes: ['id'] });
  if (!rows.length) return;
  const ids = rows.map((r) => r.id);
  await Message.update({ status }, { where: { id: ids } });
  emitToConversation(conversation, 'messages:status', { conversation_id: conversation.id, ids, status });
}

/** Instagram read receipt carries a mid: mark that message and every earlier outgoing one read. */
export async function applyReadUpTo(platformMessageId) {
  const message = await Message.findOne({ where: { platform_message_id: platformMessageId } });
  if (!message) return;
  const conversation = await Conversation.findByPk(message.conversation_id, { attributes: ['id', 'assigned_to'] });
  const where = {
    conversation_id: message.conversation_id,
    direction: 'out',
    status: { [Op.in]: ['sent', 'delivered'] },
    id: { [Op.lte]: message.id },
  };
  const rows = await Message.findAll({ where, attributes: ['id'] });
  if (!rows.length) return;
  const ids = rows.map((r) => r.id);
  await Message.update({ status: 'read' }, { where: { id: ids } });
  emitToConversation(conversation, 'messages:status', { conversation_id: conversation.id, ids, status: 'read' });
}

/** Store a customer reaction on the target message (emoji null/'' removes it). */
export async function applyReaction({ platformMessageId, emoji }, { retry = true } = {}) {
  const message = await findByPlatformIdOrRetry(platformMessageId, retry, () =>
    applyReaction({ platformMessageId, emoji }, { retry: false }),
  );
  if (!message) return;
  const metadata = { ...(message.metadata || {}) };
  if (emoji) metadata.reaction = emoji;
  else delete metadata.reaction;
  await message.update({ metadata });
  await emitMessageUpdate(message);
}

export async function markDeleted(platformMessageId, { retry = true } = {}) {
  const message = await findByPlatformIdOrRetry(platformMessageId, retry, () =>
    markDeleted(platformMessageId, { retry: false }),
  );
  if (!message) return;
  await message.update({ metadata: { ...(message.metadata || {}), deleted: true } });
  await emitMessageUpdate(message);
}
