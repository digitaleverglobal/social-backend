export const MESSAGE_TYPES = ['text', 'image', 'video', 'audio', 'file', 'sticker', 'location', 'template', 'unsupported'];

// Outgoing status progression. A webhook must never move a message "backwards"
// (e.g. a late "delivered" arriving after "read").
const STATUS_RANK = { pending: 0, sent: 1, delivered: 2, read: 3, failed: 4 };

export function shouldApplyStatus(current, next) {
  if (!(next in STATUS_RANK)) return false;
  if (current === 'failed') return false;
  if (next === 'failed') return true;
  return (STATUS_RANK[next] ?? -1) > (STATUS_RANK[current] ?? -1);
}

export function previewFor(type, content) {
  const text = (content || '').replace(/\s+/g, ' ').trim();
  const labels = {
    image: '📷 Photo',
    video: '🎥 Video',
    audio: '🎤 Audio',
    file: '📎 File',
    sticker: '💟 Sticker',
    location: '📍 Location',
    template: '📝 Template',
    unsupported: 'Unsupported message',
  };
  if (type === 'text' || type === 'template') return (text || labels[type] || '').slice(0, 250);
  return (text ? `${labels[type] || ''} ${text}` : labels[type] || '').trim().slice(0, 250);
}

export function typeFromMime(mime = '') {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'file';
}

export const WINDOW_MS = 24 * 60 * 60 * 1000;

/** Meta's 24-hour customer service window, computed from the last inbound message. */
export function windowState(lastInboundAt) {
  if (!lastInboundAt) return { open: false, expiresAt: null };
  const expiresAt = new Date(new Date(lastInboundAt).getTime() + WINDOW_MS);
  return { open: expiresAt.getTime() > Date.now(), expiresAt };
}
