/**
 * Human-readable explanations for common Graph API / WhatsApp error codes,
 * shown to agents next to a failed message.
 */
const WHATSAPP = {
  130429: 'Rate limit reached for this phone number. Try again shortly.',
  131026: 'Message undeliverable: the number may not be on WhatsApp, or the customer needs to update WhatsApp or accept new terms.',
  131047: 'More than 24 hours have passed since the customer last replied. Send an approved template instead.',
  131048: 'Spam rate limit hit: too many messages were blocked or reported. Slow down.',
  131051: 'This message type is not supported.',
  131052: 'The media file could not be downloaded from the customer message.',
  131053: 'Media upload failed. Check the file type and size limits.',
  131056: 'Too many messages to this customer in a short time. Wait before sending again.',
  132000: 'The number of template parameters does not match the template.',
  132001: 'The template does not exist in this language, or is not approved yet.',
  132005: 'Template text is too long after filling in the parameters.',
  132007: 'The template content violates WhatsApp policy.',
  132012: 'Template parameter format mismatch (e.g. a media header is missing).',
  133010: 'This phone number is not registered with the Cloud API.',
};

const MESSAGING = {
  551: 'This person isn’t available right now (they may have blocked the Page or deactivated their account).',
  '10:2018278': 'Outside the allowed messaging window. Wait for the customer to message again.',
  '10:2534022': 'Outside the allowed messaging window. Wait for the customer to message again.',
  '100:2018001': 'No matching user found for this recipient.',
  '100:2018109': 'The attachment could not be fetched. Check that PUBLIC_URL is reachable from the internet.',
  613: 'Rate limit reached. Try again shortly.',
};

const COMMON = {
  4: 'Application request limit reached. Try again later.',
  10: 'Permission denied. Check the token permissions for this channel.',
  190: 'The channel access token is invalid or expired. Update the token in Channels.',
  200: 'Permission denied. Check the token permissions for this channel.',
};

export function describeMetaError({ code, subcode, message } = {}, platform) {
  const table = platform === 'whatsapp' ? WHATSAPP : MESSAGING;
  const hint = table[`${code}:${subcode}`] || table[code] || COMMON[code];
  const ref = code ? ` (Meta error ${code}${subcode ? `/${subcode}` : ''})` : '';
  if (hint) return `${hint}${ref}`;
  return `${message || 'Send failed'}${ref}`;
}

/** Errors that mean the channel's token is unusable rather than a problem with one message. */
export const isTokenError = (err) => err?.code === 190;
