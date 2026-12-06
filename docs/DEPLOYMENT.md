# Deploying to a VPS

This guide sets up the API, MySQL, PM2, Nginx and HTTPS on one Ubuntu 24.04 server. The
frontend is built and uploaded separately: see `../frontend/docs/DEPLOYMENT.md` (step 9
below points there).

```
                 ┌──────────── VPS ─────────────────────────────────────────┐
 browser ──443──▶│ Nginx ─ inbox.example.com ─▶ /var/www/…/frontend/current │
 Meta ─────443──▶│       └ api.example.com ──▶ 127.0.0.1:5000 (PM2: Node)  │
                 │                              └▶ MySQL 127.0.0.1:3306     │
                 └──────────────────────────────────────────────────────────┘
```

Throughout this guide, `inbox.example.com` (the panel), `api.example.com` (the API and webhook)
and `203.0.113.10` (the server's IP) are placeholders: use your own. Both hostnames are
subdomains of one domain, so the refresh cookie works with `SameSite=Lax`.

**Sizing:** 2 vCPU, 2–4 GB RAM and 40 GB of disk is plenty for a team inbox. Uploads grow
over time, so watch disk space.

---

## 1. DNS

Create two **A** records pointing to the server: `inbox` → `203.0.113.10` and `api` → `203.0.113.10`.
Wait until `dig +short api.example.com` returns the IP. Certbot needs this in step 8.

## 2. Server basics (as root, once)

```bash
adduser deploy && usermod -aG sudo deploy
rsync --archive --chown=deploy:deploy ~/.ssh /home/deploy   # copy your SSH key

# SSH: keys only, no root login
sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/; s/^#\?PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
systemctl restart ssh

apt update && apt -y upgrade
apt -y install ufw fail2ban unattended-upgrades curl git rsync
dpkg-reconfigure -plow unattended-upgrades       # automatic security updates
timedatectl set-timezone UTC

# Firewall: SSH + HTTP/HTTPS only. Port 5000 (Node) and 3306 (MySQL) stay closed.
ufw allow OpenSSH && ufw allow 'Nginx Full' 2>/dev/null || ufw allow 80,443/tcp
ufw --force enable
```

From now on, log in as `deploy`.

## 3. Install Node.js 22 LTS, PM2, Nginx, Certbot

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt -y install nodejs nginx certbot python3-certbot-nginx
sudo npm install -g pm2
node -v && pm2 -v && nginx -v
```

## 4. MySQL 8

```bash
sudo apt -y install mysql-server
sudo mysql_secure_installation          # remove anonymous users and the test DB
sudo mysql
```

```sql
CREATE DATABASE social_inbox CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'social_inbox'@'localhost' IDENTIFIED BY 'a-long-random-password';
GRANT ALL PRIVILEGES ON social_inbox.* TO 'social_inbox'@'localhost';   -- this DB only
FLUSH PRIVILEGES;
```

MySQL listens on 127.0.0.1 by default on Ubuntu (`bind-address` in
`/etc/mysql/mysql.conf.d/mysqld.cnf`). Keep it that way.

## 5. Upload the backend

```bash
sudo mkdir -p /var/www/social-inbox && sudo chown deploy:deploy /var/www/social-inbox
```

From **your machine**, in the project folder:

```bash
rsync -az --delete \
  --exclude node_modules --exclude .env --exclude uploads --exclude logs \
  backend/ deploy@203.0.113.10:/var/www/social-inbox/backend/
```

Excluded paths are never deleted on the server, so `.env`, `uploads/` and `logs/` survive
later deploys. If the code is in a Git repository, `git clone` and `git pull` on the server work too.

## 6. Configure the backend

```bash
cd /var/www/social-inbox/backend
cp .env.production.example .env && chmod 600 .env
npm ci --omit=dev
npm run gen:keys        # prints ENCRYPTION_KEY, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET
openssl rand -hex 24    # use as META_VERIFY_TOKEN
nano .env
```

Fill in every value:

- `CLIENT_URL=https://inbox.example.com` and `PUBLIC_URL=https://api.example.com`
- the database credentials from step 4
- the generated keys
- `META_APP_SECRET`, plus `META_INSTAGRAM_APP_SECRET` if you use Instagram Login
- `META_VERIFY_TOKEN`
- `SEED_ADMIN_*`, with a 12+ character password

> **Back up `ENCRYPTION_KEY` somewhere safe (a password manager).** Channel access tokens
> are encrypted with it. If you lose it, every channel has to be reconnected.

If something is insecure, the API refuses to start in production and lists what to fix.
That covers placeholder secrets, non-https URLs and `COOKIE_SECURE` not set to `true`.

```bash
NODE_ENV=production npx sequelize-cli db:migrate
NODE_ENV=production npx sequelize-cli db:seed:all
```

After the first login, change the admin password from Settings. Then remove `SEED_ADMIN_PASSWORD` from `.env`.

## 7. PM2

```bash
cd /var/www/social-inbox/backend
pm2 start ecosystem.config.cjs --env production
pm2 save
pm2 startup systemd     # prints a sudo command: run it so PM2 starts on boot
curl -s http://127.0.0.1:5000/health   # {"status":"ok","db":"ok",...}

# Log rotation: 20 MB per file, 14 files kept, compressed
pm2 install pm2-logrotate
pm2 set pm2-logrotate:max_size 20M
pm2 set pm2-logrotate:retain 14
pm2 set pm2-logrotate:compress true
```

`ecosystem.config.cjs` runs **one** instance in fork mode, on purpose: Socket.IO rooms,
rate-limit counters and webhook retry timers live in process memory. The file explains this
in more detail. It also sets:

- a restart if memory exceeds 512 MB
- exponential back-off on crash loops
- graceful shutdown: Node closes sockets, HTTP and DB within 10 s
- `wait_ready`: PM2 waits for the server to listen before treating a start or reload as done

## 8. Nginx and HTTPS

```bash
cd /var/www/social-inbox/backend
sudo cp deploy/nginx/api.conf /etc/nginx/sites-available/social-inbox-api
sudo sed -i 's/api.example.com/api.YOURDOMAIN.com/g' /etc/nginx/sites-available/social-inbox-api
sudo ln -s /etc/nginx/sites-available/social-inbox-api /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo mkdir -p /var/www/certbot
sudo nginx -t && sudo systemctl reload nginx
```

Do the same for the panel with `frontend/deploy/nginx/frontend.conf`. In that file, replace
**both** `inbox.example.com` and `api.example.com`: the panel's CSP allows connections only to
your API. Then:

```bash
sudo certbot --nginx -d api.example.com -d inbox.example.com --redirect -m you@example.com --agree-tos
sudo certbot renew --dry-run      # renewal runs automatically from a systemd timer
```

Certbot adds the `listen 443 ssl` lines, the certificate paths and the HTTP→HTTPS redirect
to both files.

What `api.conf` does:

- **Locations:** `/api/`, `/socket.io/` (WebSocket upgrade, 75 s timeouts, above Socket.IO's
  45 s heartbeat), `/webhook` (raw body untouched, so the signature check works), `/uploads/`
  and `/health`. Everything else returns 404 from Nginx.
- **Limits and headers:** per-IP rate limits for login and the API, 30 MB uploads, and an
  `X-Request-Id` that the app reuses in its logs.

## 9. Frontend

Follow `../frontend/docs/DEPLOYMENT.md`. In short, run this on your machine:

```bash
cd frontend
cp .env.production.example .env.production   # set VITE_API_URL / VITE_SOCKET_URL to https://api.example.com
DEPLOY_HOST=deploy@203.0.113.10 ./deploy/deploy.sh
```

## 10. Connect Meta

In the Meta App Dashboard, set the webhook callback URL to `https://api.example.com/webhook`
and the verify token to your `META_VERIFY_TOKEN`. Then connect channels from **Channels** in
the panel; `docs/WEBHOOK_SETUP.md` has the per-platform steps. To message the public, the
app needs App Review: see `docs/META_APP_REVIEW.md`.

## 11. Smoke test

```bash
curl -s https://api.example.com/health                       # status ok, db ok
curl -sI https://inbox.example.com | grep -i content-security  # CSP present
curl -s "https://api.example.com/webhook?hub.mode=subscribe&hub.verify_token=$META_VERIFY_TOKEN&hub.challenge=ok"   # → ok
curl -s -o /dev/null -w '%{http_code}\n' https://api.example.com/.env   # → 404
```

Then, in the browser:

- log in
- open a conversation
- send a message from a real customer account and see it appear live
- reply
- check that the status ticks update

---

## Updating (each release)

```bash
# your machine
rsync -az --delete --exclude node_modules --exclude .env --exclude uploads --exclude logs \
  backend/ deploy@203.0.113.10:/var/www/social-inbox/backend/
ssh deploy@203.0.113.10 /var/www/social-inbox/backend/deploy/deploy.sh   # npm ci, migrate, reload, health check

cd frontend && DEPLOY_HOST=deploy@203.0.113.10 ./deploy/deploy.sh
```

`pm2 reload` restarts the single process, so there's a gap of about a second. Meta retries
webhooks it couldn't deliver, and the panel's Socket.IO client reconnects on its own.

**Rolling back:**

- **Frontend:** `ln -sfn /var/www/social-inbox/frontend/releases/<previous> /var/www/social-inbox/frontend/current`.
- **Backend:** rsync the previous code and run `deploy.sh`. If that release added a migration, first run `npx sequelize-cli db:migrate:undo` with the *new* code, and only after a DB backup.

## Backups

```bash
# ~/.my.cnf (chmod 600) so mysqldump needs no password on the command line
printf "[client]\nuser=social_inbox\npassword=YOUR_DB_PASSWORD\n" > ~/.my.cnf && chmod 600 ~/.my.cnf
sudo mkdir -p /var/backups/social-inbox && sudo chown deploy:deploy /var/backups/social-inbox
sudo touch /var/log/social-inbox-backup.log && sudo chown deploy:deploy /var/log/social-inbox-backup.log
crontab -e
# 15 3 * * * /var/www/social-inbox/backend/deploy/backup.sh >> /var/log/social-inbox-backup.log 2>&1
```

`deploy/backup.sh` keeps 14 days of gzipped `mysqldump`s plus a mirror of `uploads/`. Copy
`/var/backups/social-inbox` off the server as well, for example with rclone to S3 or B2.
Keep `.env` (above all `ENCRYPTION_KEY`) in your password manager. **Test a restore** once:
`gunzip -c file.sql.gz | mysql social_inbox_restore_test`.

## Logs and monitoring

| What | Where |
|------|-------|
| App (JSON lines) | `pm2 logs social-inbox-api`, files in `backend/logs/` |
| Readable app logs | `pm2 logs social-inbox-api --raw \| npx pino-pretty` |
| Nginx | `/var/log/nginx/social-inbox-*.log` |
| Process status, CPU and memory | `pm2 status`, `pm2 monit` |

Useful searches on the app log:

```bash
grep '"event":"auth.login_failed"' logs/api.out.log | tail     # failed logins
grep '"event":"auth.refresh_reuse"' logs/api.out.log           # possible stolen cookie
grep 'Rate limit hit' logs/api.out.log | tail
grep '"level":50' logs/api.out.log | tail                       # errors
grep <request-id> logs/api.out.log /var/log/nginx/social-inbox-api.access.log
```

Point an uptime monitor (UptimeRobot, Better Stack and similar) at `https://api.example.com/health`. It
returns **503** when MySQL is unreachable.

## Troubleshooting

| Symptom | Likely cause |
|---------|--------------|
| `502 Bad Gateway` | The app isn't running: check `pm2 status` and `pm2 logs`. Often `.env` is incomplete, and the production guard prints exactly what's wrong. |
| No live updates (new messages need a reload) | WebSocket not upgraded. Check that the `/socket.io/` block in Nginx has `Upgrade`/`Connection`, and that the panel CSP `connect-src` has `wss://api.YOURDOMAIN`. |
| Logged out on every reload | The refresh cookie isn't stored: needs `COOKIE_SECURE=true` over HTTPS. If the panel and API are on different registrable domains, also set `COOKIE_SAMESITE=none`. |
| CORS error in the browser console | `CLIENT_URL` must exactly match the panel origin (scheme, host, no trailing slash). |
| `403 Origin not allowed` on login | Same cause as the CORS error: `CLIENT_URL` doesn't match the panel origin. |
| Webhook "Rejected … invalid X-Hub-Signature-256" | Wrong `META_APP_SECRET`, or Instagram Login webhooks need `META_INSTAGRAM_APP_SECRET`. |
| Messenger or Instagram media send fails | `PUBLIC_URL` isn't reachable over HTTPS from the internet. |
| `429 Too many requests` for the whole office | Raise `limit` in `src/middlewares/rateLimiters.js`, or `rate` in `api.conf`. Signed-in limits are per user. |
| `413 Request Entity Too Large` | The file is bigger than `client_max_body_size` (30m). Keep `MAX_UPLOAD_MB` below it. |
