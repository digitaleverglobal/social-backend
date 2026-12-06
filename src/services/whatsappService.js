import fs from 'node:fs/promises';
import path from 'node:path';
import { graphRequest } from './metaService.js';

// WhatsApp Business Cloud API — channel.external_id is the phone_number_id,
// channel.meta.waba_id is the WhatsApp Business Account id (needed for templates).

async function send(channel, payload) {
  const data = await graphRequest({
    method: 'POST',
    path: `${channel.external_id}/messages`,
    token: channel.getAccessToken(),
    data: { messaging_product: 'whatsapp', recipient_type: 'individual', ...payload },
  });
  return { platformMessageId: data.messages?.[0]?.id };
}

export const sendText = (channel, to, text) => send(channel, { to, type: 'text', text: { body: text, preview_url: true } });

export async function uploadMedia(channel, filePath, mimeType) {
  const buffer = await fs.readFile(filePath);
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', mimeType);
  form.append('file', new Blob([buffer], { type: mimeType }), path.basename(filePath));
  const data = await graphRequest({
    method: 'POST',
    path: `${channel.external_id}/media`,
    token: channel.getAccessToken(),
    data: form,
  });
  return data.id;
}

/** type: image | video | audio | file (sent as "document") */
export async function sendMedia(channel, to, { type, mediaId, caption, filename }) {
  const waType = type === 'file' ? 'document' : type;
  const media = { id: mediaId };
  if (caption && ['image', 'video', 'document'].includes(waType)) media.caption = caption;
  if (waType === 'document' && filename) media.filename = filename;
  return send(channel, { to, type: waType, [waType]: media });
}

export const sendTemplate = (channel, to, { name, language, components }) =>
  send(channel, {
    to,
    type: 'template',
    template: { name, language: { code: language }, ...(components?.length ? { components } : {}) },
  });

export async function listTemplates(channel) {
  if (!channel.meta?.waba_id) return [];
  const data = await graphRequest({
    path: `${channel.meta.waba_id}/message_templates`,
    token: channel.getAccessToken(),
    params: { fields: 'name,language,status,category,components', limit: 200 },
  });
  return (data.data || []).filter((t) => t.status === 'APPROVED');
}

/** Resolve a media id to a short-lived download URL. */
export async function getMediaInfo(channel, mediaId) {
  const data = await graphRequest({ path: mediaId, token: channel.getAccessToken() });
  return { url: data.url, mimeType: data.mime_type, fileSize: data.file_size };
}

export async function markRead(channel, messageId) {
  await graphRequest({
    method: 'POST',
    path: `${channel.external_id}/messages`,
    token: channel.getAccessToken(),
    data: { messaging_product: 'whatsapp', status: 'read', message_id: messageId },
  });
}

export async function verifyChannel(channel) {
  const data = await graphRequest({
    path: channel.external_id,
    token: channel.getAccessToken(),
    params: { fields: 'display_phone_number,verified_name,quality_rating' },
  });
  return { id: channel.external_id, name: data.verified_name, display_phone_number: data.display_phone_number };
}

export async function subscribeWebhooks(channel) {
  if (!channel.meta?.waba_id) return { skipped: true, reason: 'Set meta.waba_id to subscribe automatically' };
  return graphRequest({
    method: 'POST',
    path: `${channel.meta.waba_id}/subscribed_apps`,
    token: channel.getAccessToken(),
  });
}
