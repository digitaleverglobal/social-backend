import fs from 'node:fs/promises';
import path from 'node:path';
import { graphRequest } from './metaService.js';

// Facebook Messenger (Messenger Platform Send API) — uses a Page access token.
const hostOf = (channel) => channel.meta?.graph_host || undefined;

async function send(channel, recipientId, message, { tag } = {}) {
  const data = await graphRequest({
    method: 'POST',
    path: 'me/messages',
    host: hostOf(channel),
    token: channel.getAccessToken(),
    data: {
      recipient: { id: recipientId },
      messaging_type: tag ? 'MESSAGE_TAG' : 'RESPONSE',
      ...(tag ? { tag } : {}),
      message,
    },
  });
  return { platformMessageId: data.message_id };
}

export const sendText = (channel, to, text, opts) => send(channel, to, { text }, opts);

/** type: image | video | audio | file — url must be publicly reachable by Meta. */
export const sendAttachment = (channel, to, { type, url }, opts) =>
  send(channel, to, { attachment: { type, payload: { url, is_reusable: true } } }, opts);

/**
 * Send a local file as a multipart upload ("filedata"), so Meta doesn't need to
 * download it from PUBLIC_URL. type: image | video | audio | file
 */
export async function sendAttachmentFile(channel, to, { type, filePath, mime, filename }, { tag } = {}) {
  const buffer = await fs.readFile(filePath);
  const form = new FormData();
  form.append('recipient', JSON.stringify({ id: to }));
  form.append('messaging_type', tag ? 'MESSAGE_TAG' : 'RESPONSE');
  if (tag) form.append('tag', tag);
  form.append('message', JSON.stringify({ attachment: { type, payload: { is_reusable: true } } }));
  form.append('filedata', new Blob([buffer], { type: mime }), filename || path.basename(filePath));
  const data = await graphRequest({
    method: 'POST',
    path: 'me/messages',
    host: hostOf(channel),
    token: channel.getAccessToken(),
    data: form,
  });
  return { platformMessageId: data.message_id };
}

export async function getProfile(channel, psid) {
  const data = await graphRequest({
    path: psid,
    host: hostOf(channel),
    token: channel.getAccessToken(),
    params: { fields: 'first_name,last_name,profile_pic' },
  });
  return {
    name: [data.first_name, data.last_name].filter(Boolean).join(' ') || null,
    avatar_url: data.profile_pic || null,
  };
}

export async function markSeen(channel, psid) {
  await graphRequest({
    method: 'POST',
    path: 'me/messages',
    host: hostOf(channel),
    token: channel.getAccessToken(),
    data: { recipient: { id: psid }, sender_action: 'mark_seen' },
  });
}

export async function verifyChannel(channel) {
  const data = await graphRequest({
    path: channel.external_id,
    host: hostOf(channel),
    token: channel.getAccessToken(),
    params: { fields: 'id,name' },
  });
  return { id: data.id, name: data.name };
}

export async function subscribeWebhooks(channel) {
  return graphRequest({
    method: 'POST',
    path: `${channel.external_id}/subscribed_apps`,
    host: hostOf(channel),
    token: channel.getAccessToken(),
    params: {
      subscribed_fields: 'messages,message_deliveries,message_reads,message_reactions,message_echoes,messaging_postbacks',
    },
  });
}
