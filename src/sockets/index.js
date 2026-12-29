import { Server } from "socket.io";
import { config } from "../config/env.js";
import { Conversation, User } from "../models/index.js";
import { verifyAccessToken } from "../services/tokenService.js";
import { canAccess } from "../services/conversationService.js";
import { logger } from "../utils/logger.js";

let io = null;

export const ROOMS = {
  admins: "admins",
  staff: "staff",
  user: (id) => `user:${id}`,
  conversation: (id) => `conversation:${id}`,
};

const MAX_TIMEOUT = 2 ** 31 - 1;
const conversationIdOf = (room) =>
  room.startsWith("conversation:") ? Number(room.slice(13)) : null;

/** Distinct users currently in a room. */
async function usersIn(room) {
  const sockets = await io.in(room).fetchSockets();
  const map = new Map();
  sockets.forEach((s) =>
    map.set(s.data.user.id, { id: s.data.user.id, name: s.data.user.name }),
  );
  return [...map.values()];
}

export async function broadcastViewers(conversationId) {
  if (!io) return;
  const room = ROOMS.conversation(conversationId);
  io.to(room).emit("conversation:viewers", {
    conversation_id: conversationId,
    viewers: await usersIn(room),
  });
}

export function initSocket(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: config.clientUrls, credentials: true },
    pingInterval: 25000,
    pingTimeout: 20000,
    // Clients only send ids, typing flags and acks: anything big is abuse
    maxHttpBufferSize: 64 * 1024,
  });

  // JWT auth on handshake: client sends { auth: { token } }.
  // The user (and role) is loaded from the DB, never trusted from the token.
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error("unauthorized"));
      const payload = verifyAccessToken(token);
      const user = await User.findByPk(payload.sub);
      if (!user || !user.is_active) return next(new Error("unauthorized"));
      socket.data.user = { id: user.id, role: user.role, name: user.name };
      socket.data.tokenExp = payload.exp * 1000;
      return next();
    } catch {
      return next(new Error("unauthorized"));
    }
  });

  io.on("connection", async (socket) => {
    const { user } = socket.data;

    // Flood guard: drop events above ~5/s sustained, disconnect a client that keeps going
    let windowStart = Date.now();
    let count = 0;
    socket.use((_packet, next) => {
      const now = Date.now();
      if (now - windowStart > 10000) {
        windowStart = now;
        count = 0;
      }
      count += 1;
      if (count === 51)
        logger.warn(
          { event: "socket.flood", userId: user.id },
          "Socket event rate exceeded",
        );
      if (count > 200) return socket.disconnect(true);
      return count > 50 ? undefined : next();
    });

    socket.join([ROOMS.staff, ROOMS.user(user.id)]);
    if (user.role === "admin") socket.join(ROOMS.admins);
    logger.debug({ userId: user.id, socketId: socket.id }, "socket connected");

    // The access token expires → drop the socket; the client refreshes and reconnects.
    const expiryTimer = setTimeout(
      () => {
        socket.emit("auth:expired");
        socket.disconnect(true);
      },
      Math.min(MAX_TIMEOUT, Math.max(0, socket.data.tokenExp - Date.now())),
    );

    // Presence: announce when the user's first tab connects
    const ownSockets = await io.in(ROOMS.user(user.id)).fetchSockets();
    if (ownSockets.length === 1) {
      socket
        .to(ROOMS.staff)
        .emit("presence:update", { user_id: user.id, online: true });
    }

    socket.on("presence:list", async (ack) => {
      if (typeof ack !== "function") return;
      ack({ online: (await usersIn(ROOMS.staff)).map((u) => u.id) });
    });

    /* ------------------------- Conversation rooms ------------------------- */

    socket.on("conversation:join", async (rawId, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const id = Number(rawId);
      if (!Number.isInteger(id) || id < 1)
        return reply({ ok: false, error: "Invalid conversation id" });
      try {
        const conversation = await Conversation.findByPk(id, {
          attributes: ["id", "assigned_to"],
        });
        if (!conversation)
          return reply({ ok: false, error: "Conversation not found" });
        if (!canAccess(socket.data.user, conversation))
          return reply({ ok: false, error: "Forbidden" });
        await socket.join(ROOMS.conversation(id));
        reply({ ok: true, viewers: await usersIn(ROOMS.conversation(id)) });
        return broadcastViewers(id);
      } catch (err) {
        logger.warn({ err: err.message }, "conversation:join failed");
        return reply({ ok: false, error: "Join failed" });
      }
    });

    socket.on("conversation:leave", async (rawId) => {
      const id = Number(rawId);
      if (!socket.rooms.has(ROOMS.conversation(id))) return;
      await socket.leave(ROOMS.conversation(id));
      broadcastViewers(id);
    });

    // "Agent is typing…" — only relayed inside a room the socket was allowed to join
    const lastTyping = new Map();
    socket.on("conversation:typing", (payload = {}) => {
      const id = Number(payload.conversationId);
      const room = ROOMS.conversation(id);
      if (!socket.rooms.has(room)) return;
      const typing = Boolean(payload.typing);
      const prev = lastTyping.get(id);
      if (typing && prev && Date.now() - prev < 1000) return; // throttle
      lastTyping.set(id, typing ? Date.now() : 0);
      socket.to(room).emit("conversation:typing", {
        conversation_id: id,
        user: { id: user.id, name: user.name },
        typing,
      });
    });

    /* ------------------------------ Teardown ------------------------------ */

    let joinedConversations = [];
    socket.on("disconnecting", () => {
      joinedConversations = [...socket.rooms]
        .map(conversationIdOf)
        .filter(Boolean);
    });

    socket.on("disconnect", async () => {
      clearTimeout(expiryTimer);
      joinedConversations.forEach((id) => broadcastViewers(id).catch(() => {}));
      const remaining = await io.in(ROOMS.user(user.id)).fetchSockets();
      if (remaining.length === 0) {
        io.to(ROOMS.staff).emit("presence:update", {
          user_id: user.id,
          online: false,
        });
        User.update(
          { last_seen_at: new Date() },
          { where: { id: user.id } },
        ).catch(() => {});
      }
    });
  });

  return io;
}

export const getIO = () => io;

/** Force-disconnect every socket of a user (deactivated, or role changed → must re-handshake). */
export async function disconnectUser(userId) {
  if (!io) return;
  io.in(ROOMS.user(userId)).disconnectSockets(true);
}

/** After a reassignment, remove sockets from the conversation room that may no longer see it. */
export async function evictUnauthorized(conversation) {
  if (!io) return;
  const room = ROOMS.conversation(conversation.id);
  const sockets = await io.in(room).fetchSockets();
  const evicted = sockets.filter((s) => !canAccess(s.data.user, conversation));
  if (!evicted.length) return;
  evicted.forEach((s) => {
    s.leave(room);
    s.emit("conversation:access_revoked", { conversation_id: conversation.id });
  });
  await broadcastViewers(conversation.id);
}
