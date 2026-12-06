#!/usr/bin/env bash
# backend/deploy/backup.sh — nightly backup of the database and uploads.
# Cron (as the deploy user):  15 3 * * * /var/www/social-inbox/backend/deploy/backup.sh >> /var/log/social-inbox-backup.log 2>&1
# MySQL credentials come from ~/.my.cnf ([client] user=… password=…), never from this file.
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DEST=${BACKUP_DIR:-/var/backups/social-inbox}
KEEP_DAYS=${KEEP_DAYS:-14}
DB=$(grep -E '^DB_NAME=' "$APP_DIR/.env" | cut -d= -f2 | tr -d '[:space:]')
STAMP=$(date +%Y%m%d-%H%M%S)

mkdir -p "$DEST/db" "$DEST/uploads"
umask 077
mysqldump --single-transaction --quick --routines --no-tablespaces "$DB" | gzip > "$DEST/db/$DB-$STAMP.sql.gz"
# Uploads are write-once (UUID names): an rsync mirror is enough
rsync -a "$APP_DIR/uploads/" "$DEST/uploads/"
find "$DEST/db" -name '*.sql.gz' -mtime +"$KEEP_DAYS" -delete
echo "$(date -Is) backup ok: $DEST/db/$DB-$STAMP.sql.gz"
# Copy $DEST off the server too (rclone/S3/another host): a backup on the same disk is not a backup.
