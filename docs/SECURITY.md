# Security review (Phase 8)

Scope: the backend in this folder, the frontend in `../frontend`, and the deployment files
(`deploy/nginx/api.conf`, `ecosystem.config.cjs`, `../frontend/deploy/nginx/frontend.conf`).
Each fix below was tested through Nginx with a real browser; see "How it was verified" at the end.

## Findings and fixes

| # | Severity | Finding | Fix |
|---|----------|---------|-----|
| 1 | **Critical** | **Stored XSS via customer media.** WhatsApp lets customers send documents of any type. A `.html` or `.svg` file was saved under `uploads/inbound` and served *inline* from the API origin. That origin also holds the `si_refresh` cookie, so a script in that file could call `/api/auth/refresh` and take over the agent's session the moment they clicked "Download file". | `src/middlewares/serveUploads.js`: only raster images, audio and video are shown inline. Every other type, SVG included, gets `Content-Disposition: attachment`. Every file gets `Content-Security-Policy: default-src 'none'; sandbox` and `nosniff`, so even a mislabelled file can't run script. |
| 2 | High | **Outgoing upload extension came from the client's file name.** `evil.html` declared as `image/png` was saved as `.html`, with the same result as #1. | `src/middlewares/upload.js` derives the extension from the allow-listed MIME type. The original name is kept only as message metadata, for display and for the WhatsApp document filename. |
| 3 | High | **Vulnerable dependencies.** `bcrypt@5` pulled in `tar` (critical, path traversal, install-time) and `react-router@6` had an open-redirect advisory. | Upgraded to `bcrypt@6` and `react-router-dom@7.18.5`. The frontend audit is now clean. See "Accepted risks" for what's left. |
| 4 | Medium | **Unsafe link schemes.** The URL of a shared post or link came from webhook data and went straight into `href`, so a `javascript:` URL would have run on click. | Frontend `safeHref()` allows only `http:` and `https:`. `mediaUrl()` accepts only absolute http(s) URLs or `/…` paths. |
| 5 | Medium | **Login timing oracle.** An unknown email skipped bcrypt and answered about 200 ms faster, which revealed which emails have accounts. | Unknown emails are compared against a dummy hash, so both paths take the same bcrypt time. |
| 6 | Medium | **Distributed brute force.** The login limit was per IP only. | Added `loginAccountLimiter`: 10 failed logins per account per 15 minutes from any IP. Nginx also allows 10 login requests per minute per IP. |
| 7 | Medium | **CSRF on cookie endpoints** relied on SameSite alone. | `requireTrustedOrigin` on `/api/auth/*` rejects browser requests whose `Origin` isn't in `CLIENT_URL` (403 `BAD_ORIGIN`). |
| 8 | Medium | **A password change didn't end other sessions,** so a stolen session survived the reset. | Changing your password revokes every refresh token for that user and issues a new one for the current browser. |
| 9 | Medium | **Insecure production config could start.** Placeholder secrets, http URLs or `COOKIE_SECURE=false` were all accepted. | `checkProductionConfig()` blocks startup with `NODE_ENV=production` on any of these, and warns on `TRUST_PROXY=0`, `ALLOW_REGISTRATION=true` or `META_GRAPH_HOST`. In production the admin seeder refuses the example password. |
| 10 | Low | **Socket abuse.** Any size of message and unlimited events per socket. | `maxHttpBufferSize` is 64 KB. A per-socket flood guard drops events above 50 per 10 s and disconnects a socket that sends more than 200. |
| 11 | Low | **Secrets could reach the logs.** The webhook verify token is in the query string, and tokens or passwords could appear in logged objects. | Query strings are dropped from request logs. Redaction covers auth headers, cookies, `Set-Cookie`, `x-hub-signature-256`, `password*`, `*token*` and `token_hash`. |
| 12 | Low | **The webhook verify token was compared with `===`**, which can leak timing. | Constant-time comparison of SHA-256 digests. |
| 13 | Low | **`webhook_logs` kept customer messages forever.** | Purged after `WEBHOOK_LOG_RETENTION_DAYS` (default 30) by the housekeeping job in `server.js`. |
| 14 | Low | **The app listened on all interfaces,** so port 5000 could bypass Nginx. | In production it binds to `127.0.0.1` (`HOST`). The firewall also closes 5000. |

## Controls already in place (re-checked)

- **Webhooks:** `X-Hub-Signature-256` HMAC is checked over the raw bytes with a timing-safe compare, and accepts more than one secret. Idempotency comes from the unique `platform_message_id`.
- **Auth:**
  - Short-lived JWT access tokens are held in memory only, never in localStorage.
  - The refresh token is in an `httpOnly` cookie scoped to `/api/auth`, and is rotated and stored hashed.
  - Reuse of an old refresh token revokes all of that user's sessions; a 30-second grace window covers several tabs refreshing at once.
- **Authorization:**
  - Roles are loaded from the DB on every request and socket handshake, never trusted from the token.
  - `canAccess()` guards every conversation route and the socket room join.
  - Losing access through reassignment evicts the agent from the live room.
  - Role change or deactivation force-disconnects the user's sockets.
- **Mass assignment:** user updates take only whitelisted fields, admins can't demote or deactivate themselves, and channel `meta` keys are whitelisted. `graph_host` is limited to `graph.facebook.com` and `graph.instagram.com`, which prevents SSRF through a channel setting.
- **Secrets at rest:** channel access tokens use AES-256-GCM, passwords use bcrypt with cost 12, and refresh tokens are stored as SHA-256 hashes.
- **Input:** express-validator on every route, a 1 MB JSON limit, a 5 MB webhook body limit, MIME allow-list and size limit on uploads, and Meta media downloads capped at 100 MB with a 60 s timeout.
- **SQL:** only Sequelize queries with bound parameters. The dashboard's timezone offset is validated as an integer before it reaches `CONVERT_TZ`.
- **Frontend:** React escapes everything and `dangerouslySetInnerHTML` is never used. External links use `rel="noreferrer"`.
- **Headers:**
  - API: helmet (HSTS, nosniff, frameguard, strict CSP).
  - Panel: a CSP with `script-src 'self'`, `frame-ancestors 'none'`, HSTS, `Referrer-Policy` and `Permissions-Policy`, set by Nginx.

## Rate limits at a glance

| Layer | Scope | Limit |
|-------|-------|-------|
| Nginx `si_auth` | `/api/auth/login`, `/register`, per IP | 10/min, burst 10 |
| Nginx `si_api` | `/api/*`, per IP | 20/s, burst 60 |
| Nginx `limit_conn` | per IP | 50 concurrent connections |
| App `apiLimiter` | `/api/*`, **per user** (per IP if anonymous) | 300/min |
| App `authLimiter` | login, register and refresh, per IP, failures only | 20 per 15 min |
| App `loginAccountLimiter` | per email, failures only | 10 per 15 min |
| App `sendLimiter` | send, template and retry, per user | 60/min |
| App `webhookLimiter` | `/webhook`, per IP, failed signatures only | 30/min |
| Socket flood guard | per socket | 50 events per 10 s; disconnects above 200 |

Signed-in limits are per user because a team behind one office NAT shares an IP. All app counters are in memory, which is correct for the single PM2 instance. If you ever run several instances, use a Redis store.

## Accepted risks

- **Media URLs are bearer links.** Anyone holding a `/uploads/...` URL can fetch the file. Names are random UUIDv4s (122 bits), the panel sends `Referrer-Policy`, and neither the app nor Nginx logs them. Outgoing files must stay public because Instagram fetches them by URL. If you need inbound media private, add signed, expiring URLs.
- **`sequelize` → `uuid` (moderate).** The bug needs a caller-supplied buffer, which Sequelize never passes. The "fix" npm offers is a downgrade to Sequelize 3.
- **`sequelize-cli` → `glob`/`minimatch` (moderate, ReDoS).** These only run in the migration CLI against our own file names. The patched versions need breaking major bumps.
- **After a password change, access tokens already issued keep working until they expire** (up to 15 min) on other devices. Their refresh tokens are revoked, so those sessions end at the next refresh. Deactivation and role changes apply immediately, because every REST call reloads the user from the DB and sockets are force-disconnected.

Re-run `npm audit --omit=dev` in both folders before each release.

## How it was verified

The backend ran behind the real Nginx configs, with the frontend built into a CSP-protected Nginx site.

- **Phase 6 browser suite:** 49/49 (message types, uploads, media display, realtime over the proxied WebSocket).
- **Phase 7 browser suite:** 46/46, with no CSP violations in the console.
- **Phase 8 security suite:** 40/40, covering:
  - headers on HTML, SVG and PNG files
  - upload extension
  - timing
  - Origin guard
  - password-change revocation
  - per-account lockout
  - X-Forwarded-For spoofing
  - Nginx limits and 404s
  - request IDs
  - webhook through the proxy
  - socket flood and size limits
  - log redaction
- **PM2:**
  - start with `wait_ready`
  - reload to a new PID with no downtime
  - restart after `kill -9`
  - graceful SIGINT shutdown
- **Production guard:** refuses the development `.env` and accepts a proper production config.
