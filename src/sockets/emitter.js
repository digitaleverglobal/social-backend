import { getIO, ROOMS, evictUnauthorized } from './index.js';
import { logger } from '../utils/logger.js';

/**
 * Who receives conversation events (mirrors conversationService.canAccess):
 *  - admins see everything
 *  - an assigned conversation goes to its assignee
 *  - an unassigned conversation goes to every agent (so it can be picked up)
 *
 * Inbox data events (messages, statuses, conversation updates) use these user/role
 * rooms so the conversation list stays live even when a chat isn't open.
 * `conversation:{id}` rooms are for collaboration inside an open chat
 * (viewers, typing, notes) — see sockets/index.js.
 */
export function roomsFor(conversation) {
  return conversation.assigned_to ? [ROOMS.admins, ROOMS.user(conversation.assigned_to)] : [ROOMS.staff];
}

export function emitToConversation(conversation, event, payload) {
  const io = getIO();
  if (!io) return;
  io.to(roomsFor(conversation)).emit(event, payload);
}

/** Events only relevant to people with the chat open (e.g. internal notes). */
export function emitToConversationRoom(conversationId, event, payload) {
  getIO()?.to(ROOMS.conversation(conversationId)).emit(event, payload);
}

/**
 * Broadcast an updated conversation. If the assignee changed, tell users who can
 * no longer see it to drop it, and remove them from its live room.
 */
export function emitConversationUpdated(conversationJson, previousAssignee) {
  const io = getIO();
  if (!io) return;
  const rooms = roomsFor(conversationJson);
  io.to(rooms).emit('conversation:updated', conversationJson);

  if (previousAssignee !== undefined && previousAssignee !== conversationJson.assigned_to) {
    const lostRooms = previousAssignee ? [ROOMS.user(previousAssignee)] : [ROOMS.staff];
    io.to(lostRooms).except(rooms).emit('conversation:removed', { id: conversationJson.id });
    evictUnauthorized(conversationJson).catch((err) => logger.warn({ err: err.message }, 'evict failed'));
  }
}
