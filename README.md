# Social Inbox — Backend

Express + Sequelize (MySQL) + Socket.IO API for a unified Meta inbox: Facebook Messenger, Instagram Direct and WhatsApp Business Cloud API.

## Requirements

- Node.js 20+
- MySQL 8 (or MariaDB 10.6+)
- A Meta app with the Messenger / Instagram / WhatsApp products added
- A public HTTPS URL for webhooks (in development: `ngrok http 5000`)

## Setup

```bash
cd backend
npm install
cp .env.example .env
npm run gen:keys          # paste the generated values into .env
# edit .env: DB_*, META_APP_SECRET, META_VERIFY_TOKEN, GRAPH_API_VERSION, CLIENT_URL, PUBLIC_URL

npm run db:create         # creates DB_NAME (or create it manually with utf8mb4)
npm run db:migrate
npm run db:seed           # admin user from SEED_ADMIN_* + default tags/quick replies
```

## Run

```bash
cd backend
npm run dev               # node --watch, http://localhost:5000
npm start                 # production
```

Sign in with `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` (default `admin@example.com` / `ChangeMe123!`). Change that password right away under Settings.

## Connecting Meta

1. **Webhook**: in the Meta App Dashboard → Webhooks, set the callback URL to `PUBLIC_URL/webhook` and the verify token to `META_VERIFY_TOKEN`. Subscribe to:
   - Page: `messages`, `message_deliveries`, `message_reads`, `message_reactions`, `message_echoes`, `messaging_postbacks`
   - Instagram: `messages`, `messaging_seen`, `message_reactions`
   - WhatsApp Business Account: `messages`
2. **Channels**: in the panel (admin), go to Channels → Connect, then enter:
   - Messenger: the Page ID and a Page access token (`pages_messaging`)
   - Instagram: the IG professional account ID and a Page token (`instagram_manage_messages`). If you use *Instagram Login*, pick the `graph.instagram.com` host and use an IG user token.
   - WhatsApp: the phone number ID, the WABA ID and a System User token (`whatsapp_business_messaging`, `whatsapp_business_management`)

   The token is checked against the Graph API and the asset is subscribed to the app's webhooks automatically. Tokens are stored AES-256-GCM encrypted and never returned by the API.

Step-by-step ngrok + Meta dashboard guide: **[docs/WEBHOOK_SETUP.md](docs/WEBHOOK_SETUP.md)**.
Test without Meta: `npm run webhook:test -- whatsapp --channel <phone_number_id> --text "hi"`.

## Architecture notes

| Concern | Implementation |
| --- | --- |
| Webhook signature | `express.raw()` on `/webhook` only. HMAC-SHA256 of the raw bytes with `META_APP_SECRET`, compared in constant time (`services/metaService.js`) |
| Fast ack | Responds `200` first, then processes in `setImmediate`. Each payload is stored in `webhook_logs` with `processed` / `error` |
| Idempotency | Unique index on `messages.platform_message_id`. Duplicate deliveries are skipped (checked first, with the unique-constraint error as the backstop) |
| Status updates | `sent → delivered → read` never goes backwards. Messenger watermarks and Instagram read receipts are applied in bulk |
| Echoes | Messenger/IG echoes are processed after 5 s, so replies sent from the panel aren't stored twice |
| 24h window | Taken from `conversations.last_inbound_at`. WhatsApp outside the window allows templates only. Messenger/IG can use the `HUMAN_AGENT` tag (7 days) if `META_HUMAN_AGENT_TAG=true` |
| Outgoing flow | Saved as `pending` → pushed over the socket → Graph API call → `sent` (with platform id) or `failed` (with error) → pushed again |
| Media | Inbound media is downloaded to `uploads/inbound`, because Meta CDN links expire and WhatsApp needs an authenticated fetch. Outgoing media: WhatsApp uploads via `/media`; Messenger/IG send a public URL under `PUBLIC_URL/uploads/outgoing` |
| Realtime | Socket.IO checks the JWT on handshake. Rooms are `admins`, `staff` and `user:{id}`. Assigned conversations go to admins + the assignee, unassigned ones to all staff |
| Auth | 15 min access JWT plus a rotating refresh token in an httpOnly cookie (stored hashed). Reusing a refresh token revokes all sessions |
| Visibility | Admins see everything. Agents see conversations assigned to them plus unassigned ones. Replying to an unassigned conversation assigns it to the agent |

## API overview (all under `/api`, Bearer token)

```
POST   /auth/login | /auth/refresh | /auth/logout      GET/PATCH /auth/me
GET    /conversations?platform&status&assigned=me|unassigned&unread&tag_id&search&page
GET    /conversations/:id                 GET  /conversations/:id/messages?before=<id>&limit
POST   /conversations/:id/messages        (JSON {text} or multipart file + text)
POST   /conversations/:id/template        (WhatsApp {name, language, components})
PATCH  /conversations/:id/status          POST /conversations/:id/assign {user_id|null}
POST   /conversations/:id/read            GET/POST/DELETE /conversations/:id/notes
POST   /conversations/:id/tags            DELETE /conversations/:id/tags/:tagId
GET/POST/PATCH/DELETE /users (admin)      GET /users/assignable
GET/POST/PATCH/DELETE /channels (admin)   POST /channels/:id/test   GET /channels/:id/templates
GET/POST/PATCH/DELETE /tags  /quick-replies
GET    /dashboard/stats?days=30
GET    /webhook-logs?processed=false   GET /webhook-logs/:id   POST /webhook-logs/:id/replay   (admin)
GET/POST /webhook                         (Meta — outside /api)
```

## Socket.IO

Connect with `io(SOCKET_URL, { auth: { token: <access token> } })`. The JWT is verified on handshake and the user/role is loaded from the DB.

**Rooms**

| Room | Members | Used for |
| --- | --- | --- |
| `user:{id}` | every tab of that user | assignment notices, targeted events |
| `admins` | admins | assigned conversations' events |
| `staff` | everyone | unassigned conversations' events, presence |
| `conversation:{id}` | sockets that joined an open chat (access-checked) | viewers, typing, internal notes |

**Client → server**

| Event | Payload | Ack |
| --- | --- | --- |
| `conversation:join` | `conversationId` | `{ ok, viewers }` or `{ ok: false, error }` |
| `conversation:leave` | `conversationId` | — |
| `conversation:typing` | `{ conversationId, typing }` | — (only relayed if joined) |
| `presence:list` | — | `{ online: [userId] }` |

**Server → client**

| Event | When |
| --- | --- |
| `message:new` | `{ message, conversation }` — inbound or outgoing message stored |
| `message:updated` | sent/delivered/read/failed, media downloaded, reaction |
| `messages:status` | `{ conversation_id, ids, status }` — bulk read/delivered (watermarks) |
| `conversation:updated` | status, assignee, tags, unread count changed |
| `conversation:removed` | `{ id }` — you can no longer see it (reassigned) |
| `conversation:assigned` | `{ conversation, by }` — assigned to you by someone else |
| `conversation:access_revoked` | `{ conversation_id }` — removed from the room after reassignment |
| `conversation:viewers` / `conversation:typing` | collaboration inside an open chat |
| `note:new` / `note:deleted` | internal notes (conversation room) |
| `presence:update` | `{ user_id, online }` |
| `auth:expired` | access token expired — the server disconnects; refresh and reconnect |

The server disconnects a user's sockets when their access token expires, their role changes or they are deactivated (`reason === 'io server disconnect'`); the frontend refreshes the token and reconnects automatically.

## Production

| Doc | What it covers |
|-----|----------------|
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | VPS setup step by step: Ubuntu, MySQL, PM2, Nginx, HTTPS, updates, rollback, backups, logs, troubleshooting |
| [docs/SECURITY.md](docs/SECURITY.md) | Security review findings and fixes, rate limits, accepted risks |
| [docs/META_APP_REVIEW.md](docs/META_APP_REVIEW.md) | Which Meta permissions to request per platform, and the screencast and submission text |
| `ecosystem.config.cjs` | PM2 process file (single fork-mode instance; the file explains why) |
| `deploy/nginx/api.conf` | Nginx reverse proxy: API, Socket.IO, webhook, uploads |
| `deploy/deploy.sh`, `deploy/backup.sh` | Server-side deploy (install, migrate, reload, health check) and nightly backup |
| `.env.production.example` | Production env template |

With `NODE_ENV=production`, the API refuses to start on insecure settings (placeholder
secrets, non-https URLs, `COOKIE_SECURE` off) and logs exactly what to fix.

Production env vars added in Phase 8:

- `HOST`: the address to listen on; defaults to `127.0.0.1` in production.
- `LOG_PRETTY`: pretty logs on or off; JSON is the default in production.
- `WEBHOOK_LOG_RETENTION_DAYS`: how long `webhook_logs` are kept; default 30.

Scaling beyond one process needs `@socket.io/redis-adapter`, a Redis store for
`express-rate-limit`, and ideally a queue (BullMQ) for webhook processing. See the comment in
`ecosystem.config.cjs`.
