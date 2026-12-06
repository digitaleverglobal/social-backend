#!/usr/bin/env node
/**
 * Send a signed, Meta-shaped webhook to your local server — test the pipeline
 * before (or without) configuring the Meta dashboard.
 *
 *   npm run webhook:test -- <platform> --channel <external_id> [options]
 *
 *   platform        whatsapp | messenger | instagram
 *   --channel       WhatsApp phone_number_id · Facebook Page ID · IG account ID
 *                   (must match a channel connected in the panel)
 *   --from          sender id (wa_id / PSID / IGSID)      default: 15551234567 / TEST_PSID / TEST_IGSID
 *   --name          WhatsApp profile name                  default: Test Customer
 *   --text          message text                           default: "Hello from the test script"
 *   --type          text | image | location                default: text
 *   --status <id>   send a WhatsApp status update for this wamid instead of a message
 *   --state         sent | delivered | read | failed       default: delivered (with --status)
 *   --url           webhook URL                            default: http://localhost:$PORT/webhook
 *   --repeat <n>    send the same payload n times (checks idempotency)
 */
import 'dotenv/config';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const platform = args[0];
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i > -1 && args[i + 1] !== undefined ? args[i + 1] : def;
};

if (!['whatsapp', 'messenger', 'instagram'].includes(platform) || !opt('channel')) {
  console.error('Usage: npm run webhook:test -- <whatsapp|messenger|instagram> --channel <external_id> [--text ..] [--type text|image|location]');
  process.exit(1);
}

const secret = process.env.META_APP_SECRET;
if (!secret) {
  console.error('META_APP_SECRET is not set in .env');
  process.exit(1);
}

const url = opt('url', `http://localhost:${process.env.PORT || 5000}/webhook`);
const channel = opt('channel');
const text = opt('text', 'Hello from the test script');
const type = opt('type', 'text');
const nowMs = Date.now();
const uid = crypto.randomBytes(6).toString('hex');

function whatsappPayload() {
  const from = opt('from', '15551234567');
  const value = {
    messaging_product: 'whatsapp',
    metadata: { display_phone_number: '15550000000', phone_number_id: channel },
  };
  const statusId = opt('status');
  if (statusId) {
    const state = opt('state', 'delivered');
    value.statuses = [
      {
        id: statusId,
        status: state,
        timestamp: String(Math.floor(nowMs / 1000)),
        recipient_id: from,
        ...(state === 'failed' ? { errors: [{ code: 131047, title: 'Re-engagement message', message: 'More than 24 hours have passed' }] } : {}),
      },
    ];
  } else {
    const base = { from, id: `wamid.TEST_${uid}`, timestamp: String(Math.floor(nowMs / 1000)) };
    const message =
      type === 'location'
        ? { ...base, type: 'location', location: { latitude: 23.8103, longitude: 90.4125, name: 'Dhaka', address: 'Dhaka, Bangladesh' } }
        : type === 'image'
          ? { ...base, type: 'image', image: { id: 'FAKE_MEDIA_ID', mime_type: 'image/jpeg', caption: text } }
          : { ...base, type: 'text', text: { body: text } };
    value.contacts = [{ profile: { name: opt('name', 'Test Customer') }, wa_id: from }];
    value.messages = [message];
  }
  return { object: 'whatsapp_business_account', entry: [{ id: 'WABA_TEST', changes: [{ field: 'messages', value }] }] };
}

function messagingPayload(object, defaultFrom) {
  const from = opt('from', defaultFrom);
  const message = { mid: `m_TEST_${uid}` };
  if (type === 'image') message.attachments = [{ type: 'image', payload: { url: 'https://picsum.photos/400/300' } }];
  if (type === 'location') message.attachments = [{ type: 'location', payload: { coordinates: { lat: 23.8103, long: 90.4125 } } }];
  if (type === 'text' || type === 'image') message.text = text;
  return {
    object,
    entry: [
      {
        id: channel,
        time: nowMs,
        messaging: [{ sender: { id: from }, recipient: { id: channel }, timestamp: nowMs, message }],
      },
    ],
  };
}

const payload =
  platform === 'whatsapp'
    ? whatsappPayload()
    : platform === 'messenger'
      ? messagingPayload('page', 'TEST_PSID')
      : messagingPayload('instagram', 'TEST_IGSID');

const raw = JSON.stringify(payload);
const signature = `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
const repeat = Number(opt('repeat', 1));

for (let i = 0; i < repeat; i += 1) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
    body: raw,
  });
  console.log(`POST ${url} → ${res.status}${res.status === 200 ? '' : ` ${await res.text()}`}`);
}
console.log('Payload:', JSON.stringify(payload, null, 2));
