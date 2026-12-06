import fs from 'node:fs';
import path from 'node:path';
import { UniqueConstraintError, Op } from 'sequelize';
import { Channel, Contact, Message, User } from '../models/index.js';
import { config } from '../config/env.js';
import { findAccessible, getConversationFull } from './conversationService.js';
import { serializeMessage } from './inboxService.js';
import { MetaApiError } from './metaService.js';
import { publicUrlFor } from './mediaService.js';
import { getPlatformService } from './platformService.js';
import * as messengerService from './messengerService.js';
import * as whatsappService from './whatsappService.js';
import { emitToConversation, emitConversationUpdated } from '../sockets/emitter.js';
import { ApiError } from '../utils/ApiError.js';
import { describeMetaError, isTokenError } from '../utils/metaErrors.js';
import { previewFor, typeFromMime, windowState } from '../utils/messageHelpers.js';
import { logger } from '../utils/logger.js';

const HUMAN_AGENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

// Maximum text length each platform accepts in a single message
export const TEXT_LIMITS = { messenger: 2000, instagram: 1000, whatsapp: 4096 };

async function loadForSending(user, conversationId) {
  const conversation = await findAccessible(user, conversationId, {
    include: [
      { model: Channel, as: 'channel' },
      { model: Contact, as: 'contact' },
    ],
  });
  if (conversation.channel.status === 'inactive') {
    throw ApiError.conflict('This channel is disabled. Re-enable it in Channels to reply.');
  }
  return conversation;
}

/** Enforce Meta's 24h customer service window. Returns a message tag to use, if any. */
export function resolveWindow(conversation) {
  const win = windowState(conversation.last_inbound_at);
  if (win.open) return { tag: undefined };

  if (conversation.platform === 'whatsapp') {
    throw ApiError.unprocessable('The 24-hour customer service window is closed. Send an approved template message instead.', {
      code: 'WINDOW_CLOSED',
    });
  }
  const since = conversation.last_inbound_at ? Date.now() - new Date(conversation.last_inbound_at).getTime() : Infinity;
  if (config.meta.humanAgentTag && since < HUMAN_AGENT_WINDOW_MS) return { tag: 'HUMAN_AGENT' };

  throw ApiError.unprocessable(
    'The 24-hour messaging window is closed. You can reply again once the customer sends a new message.',
    { code: 'WINDOW_CLOSED' },
  );
}

function assertTextLength(platform, text) {
  const max = TEXT_LIMITS[platform];
  if (text && max && text.length > max) {
    throw ApiError.unprocessable(`Message is too long for ${platform} (${text.length}/${max} characters).`, {
      code: 'TEXT_TOO_LONG',
    });
  }
}

/** Call the right Graph API endpoint for one outgoing item. */
async function performSend(conversation, item, tag) {
  const { channel, contact } = conversation;
  const to = contact.platform_user_id;
  const service = getPlatformService(channel.platform);

  if (item.kind === 'template') return whatsappService.sendTemplate(channel, to, item.template);
  if (item.kind === 'text') return service.sendText(channel, to, item.text, { tag });

  // Media
  if (channel.platform === 'whatsapp') {
    const mediaId = await whatsappService.uploadMedia(channel, item.filePath, item.mime);
    return whatsappService.sendMedia(channel, to, {
      type: item.type,
      mediaId,
      caption: item.caption,
      filename: item.filename,
    });
  }
  if (channel.platform === 'messenger') {
    // Upload the file directly: works without a public URL (e.g. on localhost)
    return messengerService.sendAttachmentFile(
      channel,
      to,
      { type: item.type, filePath: item.filePath, mime: item.mime, filename: item.filename },
      { tag },
    );
  }
  // Instagram only accepts attachments by URL, so the file must be publicly reachable
  return service.sendAttachment(channel, to, { type: item.type, url: publicUrlFor(item.mediaUrl) }, { tag });
}

/** Send an existing (pending) message row and record the outcome. */
async function deliver(conversation, message, item, tag, conversationJson, user) {
  try {
    const { platformMessageId } = await performSend(conversation, item, tag);
    // First response time counts from the first reply that actually reached Meta
    if (!conversation.first_response_at && conversation.first_inbound_at) {
      await conversation.update({ first_response_at: message.sent_at });
    }
    try {
      await message.update({ status: 'sent', platform_message_id: platformMessageId || null, error: null });
    } catch (err) {
      if (!(err instanceof UniqueConstraintError)) throw err;
      // An echo webhook already stored this mid as a separate row: drop the echo copy.
      await Message.destroy({
        where: { platform_message_id: platformMessageId, sent_by: null, id: { [Op.ne]: message.id } },
      });
      await message.update({ status: 'sent', platform_message_id: platformMessageId, error: null });
    }
  } catch (err) {
    const reason =
      err instanceof MetaApiError
        ? describeMetaError({ code: err.code, subcode: err.subcode, message: err.message }, conversation.platform)
        : err.message || 'Send failed';
    logger.warn({ err: err.message, code: err.code, conversationId: conversation.id }, 'Outgoing message failed');
    await message.update({ status: 'failed', error: reason.slice(0, 1000) });

    if (isTokenError(err)) {
      await conversation.channel.update({ status: 'error', last_error: reason });
    }
  }

  const json = serializeMessage(message, user);
  emitToConversation(conversationJson, 'message:updated', json);
  return json;
}

/** Persist as pending → emit → call Graph API → mark sent/failed → emit. */
async function dispatch(conversation, user, item, tag) {
  const now = new Date();
  const message = await Message.create({
    conversation_id: conversation.id,
    direction: 'out',
    type: item.type,
    content: item.content || null,
    media_url: item.mediaUrl || null,
    media_mime: item.mime || null,
    metadata: item.metadata || null,
    status: 'pending',
    sent_by: user.id,
    sent_at: now,
  });

  const updates = {
    last_message_at: now,
    last_message_preview: previewFor(item.type, item.content),
    last_message_direction: 'out',
  };
  if (!conversation.assigned_to && user.role === 'agent') updates.assigned_to = user.id; // replying claims it
  const previousAssignee = conversation.assigned_to;
  await conversation.update(updates);

  const conversationJson = await getConversationFull(conversation.id);
  emitToConversation(conversationJson, 'message:new', {
    message: serializeMessage(message, user),
    conversation: conversationJson,
  });
  if (previousAssignee !== conversation.assigned_to) emitConversationUpdated(conversationJson, previousAssignee);

  return deliver(conversation, message, item, tag, conversationJson, user);
}

/**
 * Send a text and/or a media attachment.
 * Messenger/IG: a caption is sent as a separate text message after the attachment.
 * WhatsApp: caption is attached to image/video/document.
 */
export async function sendReply({ user, conversationId, text, file }) {
  const conversation = await loadForSending(user, conversationId);
  const body = (text || '').trim();
  if (!body && !file) throw ApiError.badRequest('Message text or a file is required');

  const { tag } = resolveWindow(conversation);
  assertTextLength(conversation.platform, body);

  const items = [];
  if (file) {
    const type = typeFromMime(file.mimetype);
    const waCaption = conversation.platform === 'whatsapp' && type !== 'audio' ? body : '';
    items.push({
      kind: 'media',
      type,
      mime: file.mimetype,
      filePath: file.path,
      filename: file.originalname,
      mediaUrl: `/uploads/outgoing/${file.filename}`,
      caption: waCaption || undefined,
      content: waCaption || null,
      metadata: { filename: file.originalname, size: file.size },
    });
    if (body && !waCaption) items.push({ kind: 'text', type: 'text', text: body, content: body });
  } else {
    items.push({ kind: 'text', type: 'text', text: body, content: body });
  }

  const results = [];
  for (const item of items) results.push(await dispatch(conversation, user, item, tag));
  return results;
}

/** WhatsApp template message — allowed even when the 24h window is closed. */
export async function sendTemplate({ user, conversationId, name, language, components, previewText }) {
  const conversation = await loadForSending(user, conversationId);
  if (conversation.platform !== 'whatsapp') throw ApiError.badRequest('Templates are only available for WhatsApp');

  return dispatch(conversation, user, {
    kind: 'template',
    type: 'template',
    template: { name, language, components },
    content: previewText || `[Template] ${name}`,
    metadata: { template: { name, language, components } },
  });
}

/** Rebuild the send instructions for a stored outgoing message. */
function itemFromMessage(message, platform) {
  if (message.type === 'template') return { kind: 'template', template: message.metadata?.template };
  if (message.type === 'text') return { kind: 'text', text: message.content };

  if (!message.media_url?.startsWith('/uploads/')) throw ApiError.unprocessable('This message cannot be retried');
  const filePath = path.join(config.uploads.dir, message.media_url.replace(/^\/uploads\//, ''));
  if (!fs.existsSync(filePath)) throw ApiError.unprocessable('The original file is no longer available. Send it again.');
  return {
    kind: 'media',
    type: message.type,
    mime: message.media_mime,
    filePath,
    filename: message.metadata?.filename,
    mediaUrl: message.media_url,
    caption: platform === 'whatsapp' ? message.content || undefined : undefined,
  };
}

/** Re-send a failed outgoing message in place (same row, same position in the thread). */
export async function retryMessage({ user, conversationId, messageId }) {
  const conversation = await loadForSending(user, conversationId);
  const message = await Message.findOne({ where: { id: messageId, conversation_id: conversation.id } });
  if (!message) throw ApiError.notFound('Message not found');
  if (message.direction !== 'out' || message.status !== 'failed') {
    throw ApiError.conflict('Only failed outgoing messages can be retried');
  }

  // Templates bypass the window; everything else must respect it
  const { tag } = message.type === 'template' ? { tag: undefined } : resolveWindow(conversation);
  const item = itemFromMessage(message, conversation.platform);

  await message.update({ status: 'pending', error: null });
  const sender = message.sent_by ? await User.findByPk(message.sent_by, { attributes: ['id', 'name'] }) : user;
  const conversationJson = await getConversationFull(conversation.id);
  emitToConversation(conversationJson, 'message:updated', serializeMessage(message, sender));

  return deliver(conversation, message, item, tag, conversationJson, sender);
}

/** Mark a conversation read in the panel and (best effort) on the platform. */
export async function markConversationRead(user, conversationId) {
  const conversation = await findAccessible(user, conversationId, {
    include: [
      { model: Channel, as: 'channel' },
      { model: Contact, as: 'contact' },
    ],
  });
  if (conversation.unread_count === 0) return getConversationFull(conversation.id);

  await conversation.update({ unread_count: 0 });
  const json = await getConversationFull(conversation.id);
  emitConversationUpdated(json);

  const { channel, contact } = conversation;
  (async () => {
    if (channel.platform === 'whatsapp') {
      const last = await Message.findOne({
        where: { conversation_id: conversation.id, direction: 'in', platform_message_id: { [Op.ne]: null } },
        order: [['id', 'DESC']],
      });
      if (last) await whatsappService.markRead(channel, last.platform_message_id);
    } else if (windowState(conversation.last_inbound_at).open) {
      await getPlatformService(channel.platform).markSeen(channel, contact.platform_user_id);
    }
  })().catch((err) => logger.debug({ err: err.message }, 'Platform mark-read failed'));

  return json;
}
