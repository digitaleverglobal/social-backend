import { QueryTypes } from 'sequelize';
import { sequelize } from '../models/index.js';

const PLATFORMS = ['messenger', 'instagram', 'whatsapp'];
const DAY_MS = 86400000;

/**
 * Client timezone as JS getTimezoneOffset() minutes (UTC+6 → -360) → MySQL offset "+06:00".
 * Offsets work with CONVERT_TZ even when the server has no named time zone tables.
 */
function tzFromOffset(raw) {
  const offset = Math.max(-840, Math.min(840, Number.isFinite(Number(raw)) ? Number(raw) : 0));
  const total = -offset; // minutes ahead of UTC
  const sign = total >= 0 ? '+' : '-';
  const abs = Math.abs(total);
  return { offset, mysql: `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}` };
}

/** UTC instant of local midnight `days - 1` days ago, plus the list of local dates in the range. */
function localRange(days, offsetMinutes) {
  const localNow = new Date(Date.now() - offsetMinutes * 60000);
  const todayLocalMidnightUtc =
    Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate()) + offsetMinutes * 60000;
  const since = new Date(todayLocalMidnightUtc - (days - 1) * DAY_MS);
  const dates = Array.from({ length: days }, (_, i) =>
    new Date(Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate()) - (days - 1 - i) * DAY_MS)
      .toISOString()
      .slice(0, 10),
  );
  return { since, dates };
}

const num = (v) => Number(v || 0);
const avgOrNull = (v) => (v === null || v === undefined ? null : Math.round(Number(v)));

/**
 * GET /api/dashboard/stats?days=30&tz_offset=-360
 * Admins see the whole workspace; agents see their own conversations plus the
 * unassigned queue (same visibility as the inbox).
 */
export async function stats(req, res) {
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
  const tz = tzFromOffset(req.query.tz_offset);
  const { since, dates } = localRange(days, tz.offset);
  const isAdmin = req.user.role === 'admin';
  const scope = isAdmin ? '' : 'AND (c.assigned_to = :userId OR c.assigned_to IS NULL)';
  const replacements = { since, userId: req.user.id, tz: tz.mysql };
  const q = (sql) => sequelize.query(sql, { replacements, type: QueryTypes.SELECT });

  const [statusRows, unassignedRows, rangeRows, platformRows, frtRows, dailyRows] = await Promise.all([
    // Current snapshot (not range-limited)
    q(`SELECT c.status, COUNT(*) AS count FROM conversations c WHERE 1=1 ${scope} GROUP BY c.status`),
    q(`SELECT COUNT(*) AS count FROM conversations c WHERE c.assigned_to IS NULL AND c.status <> 'resolved'`),
    // Range activity
    q(`SELECT SUM(c.first_inbound_at >= :since) AS new_conversations,
              SUM(c.resolved_at >= :since AND c.status = 'resolved') AS resolved
         FROM conversations c WHERE 1=1 ${scope}`),
    q(`SELECT c.platform, m.direction, COUNT(*) AS count
         FROM messages m JOIN conversations c ON c.id = m.conversation_id
        WHERE m.created_at >= :since ${scope}
        GROUP BY c.platform, m.direction`),
    q(`SELECT AVG(TIMESTAMPDIFF(SECOND, c.first_inbound_at, c.first_response_at)) AS avg_seconds, COUNT(*) AS sample
         FROM conversations c
        WHERE c.first_response_at IS NOT NULL AND c.first_inbound_at IS NOT NULL
          AND c.first_inbound_at >= :since ${scope}`),
    q(`SELECT DATE(CONVERT_TZ(m.created_at, '+00:00', :tz)) AS day,
              SUM(m.direction = 'in') AS inbound, SUM(m.direction = 'out') AS outbound
         FROM messages m JOIN conversations c ON c.id = m.conversation_id
        WHERE m.created_at >= :since ${scope}
        GROUP BY day ORDER BY day ASC`),
  ]);

  const conversations = { open: 0, pending: 0, resolved: 0 };
  statusRows.forEach((r) => {
    conversations[r.status] = num(r.count);
  });

  const messagesPerPlatform = Object.fromEntries(PLATFORMS.map((p) => [p, { in: 0, out: 0, total: 0 }]));
  platformRows.forEach((r) => {
    const entry = messagesPerPlatform[r.platform];
    if (!entry) return;
    entry[r.direction] = num(r.count);
    entry.total += num(r.count);
  });

  // One entry per local day, including days without messages (charts must not skip gaps)
  const byDay = new Map(
    dailyRows.map((r) => [typeof r.day === 'string' ? r.day.slice(0, 10) : new Date(r.day).toISOString().slice(0, 10), r]),
  );
  const daily = dates.map((day) => ({
    day,
    inbound: num(byDay.get(day)?.inbound),
    outbound: num(byDay.get(day)?.outbound),
  }));

  res.json({
    data: {
      range_days: days,
      since,
      conversations,
      unassigned: num(unassignedRows[0]?.count),
      new_conversations: num(rangeRows[0]?.new_conversations),
      resolved_in_range: num(rangeRows[0]?.resolved),
      messages_per_platform: messagesPerPlatform,
      avg_first_response_seconds: avgOrNull(frtRows[0]?.avg_seconds),
      first_response_sample: num(frtRows[0]?.sample),
      daily,
      agents: isAdmin ? await agentStats(q) : [],
    },
  });
}

/** Per-agent workload and performance for the selected range. */
async function agentStats(q) {
  const [users, workload, resolved, replies, frt] = await Promise.all([
    q(`SELECT id, name FROM users WHERE is_active = 1 ORDER BY name`),
    q(`SELECT assigned_to AS id, SUM(status = 'open') AS open, SUM(status = 'pending') AS pending
         FROM conversations WHERE assigned_to IS NOT NULL GROUP BY assigned_to`),
    q(`SELECT assigned_to AS id, COUNT(*) AS resolved
         FROM conversations WHERE status = 'resolved' AND resolved_at >= :since AND assigned_to IS NOT NULL
        GROUP BY assigned_to`),
    q(`SELECT sent_by AS id, COUNT(*) AS replies
         FROM messages WHERE direction = 'out' AND sent_by IS NOT NULL AND status <> 'failed' AND created_at >= :since
        GROUP BY sent_by`),
    // First response time credited to whoever sent the first successful reply
    q(`SELECT fr.sent_by AS id,
              AVG(TIMESTAMPDIFF(SECOND, c.first_inbound_at, c.first_response_at)) AS avg_seconds,
              COUNT(*) AS sample
         FROM conversations c
         JOIN messages fr ON fr.id = (
              SELECT m2.id FROM messages m2
               WHERE m2.conversation_id = c.id AND m2.direction = 'out' AND m2.status <> 'failed'
               ORDER BY m2.id LIMIT 1)
        WHERE c.first_response_at IS NOT NULL AND c.first_inbound_at >= :since AND fr.sent_by IS NOT NULL
        GROUP BY fr.sent_by`),
  ]);
  const index = (rows) => new Map(rows.map((r) => [r.id, r]));
  const [w, r, rp, f] = [index(workload), index(resolved), index(replies), index(frt)];
  return users.map((u) => ({
    id: u.id,
    name: u.name,
    open: num(w.get(u.id)?.open),
    pending: num(w.get(u.id)?.pending),
    resolved: num(r.get(u.id)?.resolved),
    replies: num(rp.get(u.id)?.replies),
    avg_first_response_seconds: avgOrNull(f.get(u.id)?.avg_seconds),
    first_response_sample: num(f.get(u.id)?.sample),
  }));
}
