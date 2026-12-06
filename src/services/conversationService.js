import { Op } from 'sequelize';
import { sequelize, Conversation, Contact, Channel, User, Tag } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { windowState } from '../utils/messageHelpers.js';

export const conversationIncludes = [
  { model: Contact, as: 'contact', attributes: ['id', 'name', 'username', 'phone', 'avatar_url', 'platform_user_id'] },
  { model: Channel, as: 'channel', attributes: ['id', 'name', 'platform', 'status', 'external_id'] },
  { model: User, as: 'assignee', attributes: ['id', 'name', 'avatar_url'] },
  { model: Tag, as: 'tags', attributes: ['id', 'name', 'color'], through: { attributes: [] } },
];

export function serializeConversation(conversation) {
  const json = conversation.toJSON ? conversation.toJSON() : conversation;
  const win = windowState(json.last_inbound_at);
  return { ...json, window_open: win.open, window_expires_at: win.expiresAt };
}

export async function getConversationFull(id) {
  const conversation = await Conversation.findByPk(id, { include: conversationIncludes });
  return conversation ? serializeConversation(conversation) : null;
}

export function canAccess(user, conversation) {
  if (user.role === 'admin') return true;
  return conversation.assigned_to === null || conversation.assigned_to === user.id;
}

export async function findAccessible(user, id, options = {}) {
  const conversation = await Conversation.findByPk(id, options);
  if (!conversation) throw ApiError.notFound('Conversation not found');
  if (!canAccess(user, conversation)) throw ApiError.forbidden('This conversation is assigned to another agent');
  return conversation;
}

const like = (q) => sequelize.escape(`%${q.replace(/[\\%_]/g, '\\$&')}%`);

export async function listConversations(user, query) {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 30));
  const and = [];

  if (user.role !== 'admin') and.push({ [Op.or]: [{ assigned_to: user.id }, { assigned_to: null }] });
  if (query.platform) and.push({ platform: query.platform });
  if (query.status) and.push({ status: query.status });
  if (query.channel_id) and.push({ channel_id: Number(query.channel_id) });
  if (query.assigned === 'me') and.push({ assigned_to: user.id });
  if (query.assigned === 'unassigned') and.push({ assigned_to: null });
  if (query.unread === 'true' || query.unread === true) and.push({ unread_count: { [Op.gt]: 0 } });
  if (query.tag_id) {
    and.push(
      sequelize.literal(
        `\`Conversation\`.\`id\` IN (SELECT conversation_id FROM conversation_tags WHERE tag_id = ${Number(query.tag_id)})`,
      ),
    );
  }
  if (query.search?.trim()) {
    const q = like(query.search.trim());
    // Subqueries instead of $nested$ columns keep LIMIT correct with the belongsToMany include.
    and.push({
      [Op.or]: [
        sequelize.literal(
          `\`Conversation\`.\`contact_id\` IN (SELECT id FROM contacts WHERE name LIKE ${q} OR username LIKE ${q} OR phone LIKE ${q} OR platform_user_id LIKE ${q})`,
        ),
        sequelize.literal(`\`Conversation\`.\`id\` IN (SELECT conversation_id FROM messages WHERE content LIKE ${q})`),
      ],
    });
  }

  // Cursor pagination (keyset on last_message_at DESC, id DESC). Unlike offsets, it stays
  // correct while realtime activity keeps moving conversations to the top of the list.
  const cursor = decodeCursor(query.cursor);
  const where = { [Op.and]: cursor ? [...and, cursorCondition(cursor)] : and };
  const order = [
    ['last_message_at', 'DESC'],
    ['id', 'DESC'],
  ];

  const [rows, total] = await Promise.all([
    Conversation.findAll({
      where,
      include: conversationIncludes,
      order,
      limit: limit + 1,
      // Offset is only used by legacy ?page= callers without a cursor
      offset: cursor ? 0 : (page - 1) * limit,
    }),
    // Total for the whole filter (shown in the UI), computed on the first page only
    cursor ? Promise.resolve(null) : Conversation.count({ where: { [Op.and]: and } }),
  ]);

  const hasMore = rows.length > limit;
  const pageRows = rows.slice(0, limit);
  const last = pageRows.at(-1);
  return {
    data: pageRows.map(serializeConversation),
    meta: {
      limit,
      page: cursor ? null : page,
      total,
      hasMore,
      nextCursor: hasMore && last ? encodeCursor(last) : null,
    },
  };
}

function encodeCursor(row) {
  const t = row.last_message_at ? new Date(row.last_message_at).toISOString() : null;
  return Buffer.from(JSON.stringify({ t, id: row.id })).toString('base64url');
}

function decodeCursor(raw) {
  if (!raw) return null;
  try {
    const { t, id } = JSON.parse(Buffer.from(String(raw), 'base64url').toString('utf8'));
    if (!Number.isInteger(id) || (t !== null && Number.isNaN(Date.parse(t)))) return null;
    return { t: t === null ? null : new Date(t), id };
  } catch {
    return null;
  }
}

/** Rows strictly after the cursor in (last_message_at DESC NULLS LAST, id DESC) order. */
function cursorCondition({ t, id }) {
  if (t === null) return { last_message_at: null, id: { [Op.lt]: id } };
  return {
    [Op.or]: [
      { last_message_at: { [Op.lt]: t } },
      { last_message_at: t, id: { [Op.lt]: id } },
      { last_message_at: null },
    ],
  };
}
