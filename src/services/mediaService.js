import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import mime from 'mime-types';
import { config } from '../config/env.js';
import { downloadBinary } from './metaService.js';
import * as whatsappService from './whatsappService.js';

export const INBOUND_DIR = path.join(config.uploads.dir, 'inbound');
fs.mkdirSync(INBOUND_DIR, { recursive: true });

/**
 * Download inbound media to local storage. Meta CDN URLs (Messenger/IG) expire and
 * WhatsApp media requires an authenticated two-step fetch, so we persist a copy.
 * Returns { mediaUrl, mime } where mediaUrl is a path served under /uploads.
 */
export async function persistInboundMedia(channel, { url, waMediaId, mimeType }) {
  let downloadUrl = url;
  let token;
  let resolvedMime = mimeType;

  if (waMediaId) {
    const info = await whatsappService.getMediaInfo(channel, waMediaId);
    downloadUrl = info.url;
    resolvedMime = resolvedMime || info.mimeType;
    token = channel.getAccessToken();
  }
  if (!downloadUrl) return null;

  const { buffer, contentType } = await downloadBinary(downloadUrl, token);
  const finalMime = (resolvedMime || contentType || 'application/octet-stream').split(';')[0].trim();
  const ext = mime.extension(finalMime) || 'bin';
  const fileName = `${crypto.randomUUID()}.${ext}`;
  await fsp.writeFile(path.join(INBOUND_DIR, fileName), buffer);

  return { mediaUrl: `/uploads/inbound/${fileName}`, mime: finalMime };
}

/** Absolute public URL of a locally stored file (required for Messenger/IG URL attachments). */
export function publicUrlFor(relativeUrl) {
  if (!config.publicUrl) {
    throw new Error('PUBLIC_URL must be configured to send media on Messenger/Instagram');
  }
  return `${config.publicUrl}${relativeUrl}`;
}
