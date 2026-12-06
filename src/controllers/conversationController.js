import fs from 'node:fs/promises';
import { Op } from 'sequelize';
import { Message, Note, Tag, User } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { findAccessible, getConversationFull, listConversations } from '../services/conversationService.js';
import { sendReply, sendTemplate, markConversationRead, retryMessage } from '../services/replyService.js';
import { emitConversationUpdated, emitToConversationRoom } from '../sockets/emitter.js';
import { getIO, ROOMS } from '../sockets/index.js';

export async function list(req, res) {
  res.json(await listConversations(req.user, req.query));
}

export async function show(req, res) {
  await findAccessible(req.user, req.params.id);
  res.json({ data: await getConversationFull(req.params.id) });
}

export async function updateStatus(req, res) {
  const conversation = await findAccessible(req.user, req.params.id);
  const { status } = req.body;
  await conversation.update({ status, resolved_at: status === 'resolved' ? new Date() : null });
  const json = await getConversationFull(conversation.id);
  emitConversationUpdated(json);
  res.json({ data: json });
}

/**
 * Assign / transfer. Admins can assign anyone. Agents can claim an unassigned
 * conversation, transfer their own to a teammate, or release it (null).
 */
export async function assign(req, res) {
  const conversation = await findAccessible(req.user, req.params.id);
  const assigneeId = req.body.user_id ?? null;
  const previous = conversation.assigned_to;

  if (req.user.role !== 'admin' && previous !== null && previous !== req.user.id) {
    throw ApiError.forbidden('Only admins can reassign conversations owned by another agent');
  }
  if (assigneeId !== null) {
    const assignee = await User.findByPk(assigneeId);
    if (!assignee || !assignee.is_active) throw ApiError.badRequest('Assignee not found or inactive');
  }

  const assignee = assigneeId ? await User.findByPk(assigneeId, { attributes: ['id', 'name'] }) : null;
  await conversation.update({ assigned_to: assigneeId });

  // Optional handoff context, stored as an internal note so it stays in the conversation
  let note = null;
  const handoff = req.body.note?.trim();
  if (handoff) {
    const verb = previous && assigneeId ? 'Transferred to' : assigneeId ? 'Assigned to' : 'Unassigned';
    const created = await Note.create({
      conversation_id: conversation.id,
      user_id: req.user.id,
      body: `${verb}${assignee ? ` ${assignee.name}` : ''}: ${handoff}`,
    });
    note = { ...created.toJSON(), author: { id: req.user.id, name: req.user.name } };
    emitToConversationRoom(conversation.id, 'note:new', note);
  }

  const json = await getConversationFull(conversation.id);
  emitConversationUpdated(json, previous);

  if (assigneeId && assigneeId !== req.user.id) {
    getIO()
      ?.to(ROOMS.user(assigneeId))
      .emit('conversation:assigned', { conversation: json, by: { id: req.user.id, name: req.user.name }, note: handoff || null });
  }
  res.json({ data: json, note });
}

export async function markRead(req, res) {
  res.json({ data: await markConversationRead(req.user, req.params.id) });
}

/** Cursor pagination, newest first from the DB, returned oldest → newest for rendering. */
export async function messages(req, res) {
  const conversation = await findAccessible(req.user, req.params.id);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
  const where = { conversation_id: conversation.id };
  if (req.query.before) where.id = { [Op.lt]: Number(req.query.before) };

  const rows = await Message.findAll({
    where,
    include: [{ model: User, as: 'sender', attributes: ['id', 'name'] }],
    order: [['id', 'DESC']],
    limit: limit + 1,
  });
  const hasMore = rows.length > limit;
  res.json({ data: rows.slice(0, limit).reverse(), meta: { hasMore } });
}

export async function send(req, res) {
  let messagesSent;
  try {
    messagesSent = await sendReply({
      user: req.user,
      conversationId: req.params.id,
      text: req.body.text,
      file: req.file,
    });
  } catch (err) {
    // Request rejected before anything was stored: don't leave the upload orphaned on disk
    if (req.file) await fs.unlink(req.file.path).catch(() => {});
    throw err;
  }
  res.status(201).json({ data: messagesSent });
}

export async function retry(req, res) {
  const message = await retryMessage({
    user: req.user,
    conversationId: req.params.id,
    messageId: req.params.messageId,
  });
  res.json({ data: message });
}

export async function sendTemplateMessage(req, res) {
  const message = await sendTemplate({
    user: req.user,
    conversationId: req.params.id,
    name: req.body.name,
    language: req.body.language,
    components: req.body.components,
    previewText: req.body.preview_text,
  });
  res.status(201).json({ data: message });
}

/* ---------------- Internal notes (never sent to the customer) ---------------- */

export async function listNotes(req, res) {
  const conversation = await findAccessible(req.user, req.params.id);
  const notes = await Note.findAll({
    where: { conversation_id: conversation.id },
    include: [{ model: User, as: 'author', attributes: ['id', 'name'] }],
    order: [['created_at', 'ASC']],
  });
  res.json({ data: notes });
}

export async function addNote(req, res) {
  const conversation = await findAccessible(req.user, req.params.id);
  const note = await Note.create({ conversation_id: conversation.id, user_id: req.user.id, body: req.body.body });
  const json = { ...note.toJSON(), author: { id: req.user.id, name: req.user.name } };
  emitToConversationRoom(conversation.id, 'note:new', json);
  res.status(201).json({ data: json });
}

export async function deleteNote(req, res) {
  const conversation = await findAccessible(req.user, req.params.id);
  const note = await Note.findOne({ where: { id: req.params.noteId, conversation_id: conversation.id } });
  if (!note) throw ApiError.notFound('Note not found');
  if (req.user.role !== 'admin' && note.user_id !== req.user.id) throw ApiError.forbidden('You can only delete your own notes');
  await note.destroy();
  emitToConversationRoom(conversation.id, 'note:deleted', { id: note.id, conversation_id: conversation.id });
  res.status(204).end();
}

/* ---------------- Tags ---------------- */

export async function addTag(req, res) {
  const conversation = await findAccessible(req.user, req.params.id);
  const tag = await Tag.findByPk(req.body.tag_id);
  if (!tag) throw ApiError.notFound('Tag not found');
  await conversation.addTag(tag);
  const json = await getConversationFull(conversation.id);
  emitConversationUpdated(json);
  res.json({ data: json });
}

export async function removeTag(req, res) {
  const conversation = await findAccessible(req.user, req.params.id);
  await conversation.removeTag(Number(req.params.tagId));
  const json = await getConversationFull(conversation.id);
  emitConversationUpdated(json);
  res.json({ data: json });
}

