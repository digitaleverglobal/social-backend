# Webhook setup: ngrok + Meta Developer dashboard

Meta must reach your webhook over **public HTTPS**. In development, ngrok tunnels a public URL to your local backend.

> Meta changes its dashboard menus from time to time. The names below match the current
> "Use cases" layout; if a label differs slightly, look for the same item nearby.

---

## Part 1 — Run the backend

```bash
cd backend
npm run dev                 # note the port it prints, e.g. 5000 (or 5050 if 5000 is busy)
curl http://localhost:5000/health
```

## Part 2 — Expose localhost with ngrok

1. **Install**
   ```bash
   brew install ngrok             # macOS (Windows/Linux: https://ngrok.com/download)
   ```
2. **Authenticate** — sign up at https://dashboard.ngrok.com, copy your authtoken from *Getting Started → Your Authtoken*:
   ```bash
   ngrok config add-authtoken <YOUR_AUTHTOKEN>
   ```
3. **Get a free static domain** (recommended — otherwise the URL changes every restart and you must update Meta each time):
   ngrok dashboard → *Domains* → claim your free domain, e.g. `calm-otter-42.ngrok-free.app`.
4. **Start the tunnel** to the backend port:
   ```bash
   ngrok http --url=calm-otter-42.ngrok-free.app 5000
   # without a static domain:  ngrok http 5000
   ```
   ngrok prints `Forwarding https://calm-otter-42.ngrok-free.app -> http://localhost:5000`.
   Keep this terminal open. The inspector at http://127.0.0.1:4040 shows every request Meta sends — very useful for debugging.
5. **Tell the backend its public URL** — in `backend/.env`:
   ```
   PUBLIC_URL=https://calm-otter-42.ngrok-free.app
   ```
   Restart `npm run dev`. `PUBLIC_URL` is also used for media attachments sent to Messenger/Instagram.
6. **Check it from outside:**
   ```bash
   curl "https://calm-otter-42.ngrok-free.app/webhook?hub.mode=subscribe&hub.verify_token=<META_VERIFY_TOKEN>&hub.challenge=ok"
   # → ok
   ```

## Part 3 — Create / prepare the Meta app

1. Go to https://developers.facebook.com/apps → **Create app**.
2. Choose the use cases you need (you can add more later):
   - *Engage with customers on Messenger from Meta* → Messenger
   - *Manage messaging & content on Instagram* → Instagram
   - *Connect with customers through WhatsApp* → WhatsApp (requires selecting/creating a Business portfolio)
3. **App secret** → *App settings → Basic → App secret → Show*. Put it in `backend/.env`:
   ```
   META_APP_SECRET=<app secret>
   META_VERIFY_TOKEN=<any long random string you invent>
   GRAPH_API_VERSION=v21.0      # or the version shown in your dashboard
   ```
   Restart the backend after editing `.env`.

## Part 4 — WhatsApp Cloud API

1. App dashboard → **WhatsApp → API Setup**.
   - Copy the **Phone number ID** and the **WhatsApp Business Account ID**.
   - The temporary access token on this page expires in 24 h — fine for a first test. For production create a **System User** in Business Settings → *Users → System users*, assign the app + WhatsApp account, and generate a token with `whatsapp_business_messaging` and `whatsapp_business_management`.
   - With the test number, add your own phone under *To* → *Manage phone number list* (only listed numbers can message it).
2. **WhatsApp → Configuration → Webhook → Edit**
   - Callback URL: `https://calm-otter-42.ngrok-free.app/webhook`
   - Verify token: the exact value of `META_VERIFY_TOKEN`
   - Click **Verify and save**. Meta calls `GET /webhook`; the backend log shows `Webhook verified by Meta`.
3. Same page → *Webhook fields* → **Manage** → subscribe to **messages** (this one field carries both incoming messages and sent/delivered/read/failed statuses).
4. In the panel: **Channels → Connect → WhatsApp** with Phone number ID, WABA ID and the token → it verifies the token and subscribes the WABA to your app.
5. Send a WhatsApp message from your phone to the business number → it appears in the inbox.

## Part 5 — Facebook Messenger

1. App dashboard → **Messenger → Messenger API Settings** (under the Messenger use case → *Customize*).
2. **Configure webhooks**
   - Callback URL: `https://calm-otter-42.ngrok-free.app/webhook`
   - Verify token: `META_VERIFY_TOKEN` → **Verify and save**
3. **Generate access tokens** → *Add Page* (connect your Facebook Page) → **Generate** a Page access token. Note the **Page ID** shown there (also under the Page's *About → Page transparency*).
4. Webhook fields for the Page — subscribe to:
   `messages`, `message_deliveries`, `message_reads`, `message_reactions`, `message_echoes`, `messaging_postbacks`
5. In the panel: **Channels → Connect → Messenger** with Page ID + Page token. The "Verify & subscribe" step calls `POST /{page-id}/subscribed_apps` with those fields — without it, no events arrive even if the app is configured.
6. Message the Page from a personal Facebook account.

## Part 6 — Instagram Direct

Two options; pick the one matching how your Instagram account is connected.

**A. Instagram API with Facebook Login (Instagram professional account linked to a Facebook Page)**
1. App dashboard → **Messenger → Instagram settings** (or *Messenger API Settings for Instagram*).
2. Configure webhooks with the same callback URL + verify token; subscribe the **instagram** object to `messages`, `messaging_seen`, `message_reactions`.
3. Generate a Page access token for the Page linked to the IG account (permissions `instagram_basic`, `instagram_manage_messages`, `pages_manage_metadata`).
4. Find the **Instagram account ID**: Graph API Explorer → `GET /{page-id}?fields=instagram_business_account`.
5. Panel: **Channels → Connect → Instagram** → IG account ID, the Page token, *Linked Facebook Page ID* = page id, host = `graph.facebook.com`.

**B. Instagram API with Instagram Login (no Facebook Page needed)**
1. App dashboard → **Instagram → API setup with Instagram login**.
2. *Generate access tokens* → add your IG professional account → generate the token; note the IG user ID.
3. *Configure webhooks* → callback URL + verify token → subscribe to `messages`, `messaging_seen`, `message_reactions`.
4. Copy the **Instagram app secret** from that page into `backend/.env` as `META_INSTAGRAM_APP_SECRET` — these webhooks are signed with it, not with the Meta app secret.
5. Panel: **Channels → Connect → Instagram** → IG user ID, the IG token, host = `graph.instagram.com`.

**Either way:** in the Instagram app on your phone, enable *Settings → Messages and story replies → Message controls → Connected tools → Allow access to messages*. Without it, the API receives nothing.

## Part 7 — Development mode vs Live

- While the app is in **Development** mode, Messenger/Instagram only deliver webhooks for people who have a role on the app (*App roles → Roles*: admin, developer, tester). Message your Page/IG from such an account.
- To receive messages from the public: complete **App Review** for `pages_messaging` / `instagram_manage_messages` (Advanced Access), complete Business Verification, then switch the app to **Live**.
- WhatsApp test numbers only reach the recipient numbers you added; a real number needs a verified business and display name.

## Part 8 — Testing without Meta

The backend ships a script that sends correctly signed, Meta-shaped payloads:

```bash
cd backend
npm run webhook:test -- whatsapp  --channel <phone_number_id> --text "hi"
npm run webhook:test -- messenger --channel <page_id> --type image
npm run webhook:test -- instagram --channel <ig_account_id> --type location
npm run webhook:test -- whatsapp  --channel <phone_number_id> --repeat 3      # idempotency: stored once
npm run webhook:test -- whatsapp  --channel <phone_number_id> --status <wamid> --state read
# add --url https://calm-otter-42.ngrok-free.app/webhook to go through the tunnel
```

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| "The callback URL or verify token couldn't be validated" | Backend or ngrok not running, wrong URL (must end with `/webhook`), or `META_VERIFY_TOKEN` mismatch (backend logs `Webhook verification failed`) |
| Requests arrive in the ngrok inspector but backend answers **401** | `META_APP_SECRET` is wrong (or, for Instagram Login, `META_INSTAGRAM_APP_SECRET` is missing). Restart after editing `.env` |
| 200 but nothing in the inbox | Check `GET /api/webhook-logs?processed=false` (admin). "No connected … channel" → connect it with that exact ID, then `POST /api/webhook-logs/:id/replay` |
| Messenger/IG: no POSTs at all | Page not subscribed (use *Verify & subscribe* in Channels), app in Development mode and sender has no app role, or IG "Allow access to messages" is off |
| WhatsApp replies fail with code 131047 | 24-hour window closed — send a template |
| Messenger/IG media replies fail | `PUBLIC_URL` must be the public HTTPS URL so Meta can download `/uploads/outgoing/...` |
| URL changed after restarting ngrok | Use a static domain, or update the callback URL in Meta and `PUBLIC_URL` each time |

`webhook_logs` stores every signed payload (raw JSON, `processed`, `error`) — the first place to look when something doesn't show up. Prune it periodically in production.
