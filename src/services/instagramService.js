import { graphRequest } from './metaService.js';

/**
 * Instagram Direct (Messenger Platform for Instagram).
 * - "Instagram API with Facebook Login": token = Page access token, host graph.facebook.com (default)
 * - "Instagram API with Instagram Login": token = IG user token, set channel.meta.graph_host = "https://graph.instagram.com"
 */
const hostOf = (channel) => channel.meta?.graph_host || undefined;
const isInstagramLogin = (channel) => /graph\.instagram\.com/.test(channel.meta?.graph_host || '');

async function send(channel, recipientId, message, { tag } = {}) {
  const data = await graphRequest({
    method: 'POST',
    path: 'me/messages',
    host: hostOf(channel),
    token: channel.getAccessToken(),
    data: {
      recipient: { id: recipientId },
      ...(tag ? { messaging_type: 'MESSAGE_TAG', tag } : {}),
      message,
    },
  });
  return { platformMessageId: data.message_id };
}

export const sendText = (channel, to, text, opts) => send(channel, to, { text }, opts);

/** type: image | video | audio | file */
export const sendAttachment = (channel, to, { type, url }, opts) =>
  send(channel, to, { attachment: { type, payload: { url } } }, opts);

export async function getProfile(channel, igsid) {
  const data = await graphRequest({
    path: igsid,
    host: hostOf(channel),
    token: channel.getAccessToken(),
    params: { fields: 'name,username,profile_pic' },
  });
  return {
    name: data.name || data.username || null,
    username: data.username || null,
    avatar_url: data.profile_pic || null,
  };
}

export async function markSeen(channel, igsid) {
  await graphRequest({
    method: 'POST',
    path: 'me/messages',
    host: hostOf(channel),
    token: channel.getAccessToken(),
    data: { recipient: { id: igsid }, sender_action: 'mark_seen' },
  });
}

export async function verifyChannel(channel) {
  const data = await graphRequest({
    path: isInstagramLogin(channel) ? 'me' : channel.external_id,
    host: hostOf(channel),
    token: channel.getAccessToken(),
    params: { fields: isInstagramLogin(channel) ? 'user_id,username,name' : 'id,username,name' },
  });
  return { id: data.user_id || data.id, name: data.name || data.username, username: data.username };
}

export async function subscribeWebhooks(channel) {
  if (isInstagramLogin(channel)) {
    return graphRequest({
      method: 'POST',
      path: 'me/subscribed_apps',
      host: hostOf(channel),
      token: channel.getAccessToken(),
      params: { subscribed_fields: 'messages,messaging_seen,message_reactions' },
    });
  }
  if (!channel.meta?.page_id) {
    return { skipped: true, reason: 'Set meta.page_id (the linked Facebook Page) to subscribe automatically' };
  }
  return graphRequest({
    method: 'POST',
    path: `${channel.meta.page_id}/subscribed_apps`,
    token: channel.getAccessToken(),
    params: { subscribed_fields: 'messages' },
  });
}
