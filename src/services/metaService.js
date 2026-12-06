import crypto from 'node:crypto';
import axios from 'axios';
import { config } from '../config/env.js';

/** Normalized Graph API error. */
export class MetaApiError extends Error {
  constructor(message, { status, code, subcode, type, fbtraceId } = {}) {
    super(message);
    this.name = 'MetaApiError';
    this.status = status;
    this.code = code;
    this.subcode = subcode;
    this.type = type;
    this.fbtraceId = fbtraceId;
  }
}

const http = axios.create({ timeout: 20000 });

export function graphUrl(path, host = config.meta.graphHost) {
  return `${host.replace(/\/$/, '')}/${config.meta.graphVersion}/${String(path).replace(/^\//, '')}`;
}

function toMetaError(err) {
  const fb = err.response?.data?.error;
  if (fb) {
    return new MetaApiError(fb.error_user_msg || fb.message || 'Graph API error', {
      status: err.response.status,
      code: fb.code,
      subcode: fb.error_subcode,
      type: fb.type,
      fbtraceId: fb.fbtrace_id,
    });
  }
  return new MetaApiError(err.message || 'Graph API request failed', { status: err.response?.status });
}

/**
 * Call the Graph API. The token goes in the Authorization header (never in the URL)
 * so it never ends up in proxy/access logs.
 */
export async function graphRequest({ method = 'GET', path, token, params, data, host, headers }) {
  try {
    const res = await http.request({
      method,
      url: graphUrl(path, host),
      params,
      data,
      headers: { Authorization: `Bearer ${token}`, ...headers },
    });
    return res.data;
  } catch (err) {
    throw toMetaError(err);
  }
}

/** Download a binary (media) from a URL, optionally authenticated (WhatsApp media URLs require it). */
export async function downloadBinary(url, token, maxBytes = 100 * 1024 * 1024) {
  try {
    const res = await http.get(url, {
      responseType: 'arraybuffer',
      maxContentLength: maxBytes,
      timeout: 60000,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    return { buffer: Buffer.from(res.data), contentType: res.headers['content-type'] };
  } catch (err) {
    throw toMetaError(err);
  }
}

/**
 * Verify X-Hub-Signature-256 = "sha256=" + HMAC_SHA256(app_secret, raw_body).
 * Must run on the exact raw bytes Meta sent.
 */
export function verifySignature(rawBody, header) {
  if (!header || !header.startsWith('sha256=') || !Buffer.isBuffer(rawBody)) return false;
  const received = Buffer.from(header.slice(7), 'hex');
  // Instagram-Login apps sign with the Instagram app secret, so accept any configured secret
  return config.meta.appSecrets.some((secret) => {
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
  });
}

/** Compute a signature header the way Meta does (used by the local test script). */
export function signPayload(rawBody, secret = config.meta.appSecret) {
  return `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}
