import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';
import User from '../models/User.js';
import { verifyAccessToken, isTokenVersionStale } from '../utils/token.js';

// Verify an access token and its tokenVersion (revoked by password reset). Throws on failure.
const resolveTokenUserId = async (token) => {
  const decoded = verifyAccessToken(token);
  const userId = decoded.id?.toString();
  if (!userId) throw new Error('unauthorized');
  if (typeof decoded.tv === 'number') {
    const user = await User.findById(userId).select('tokenVersion').lean();
    if (!user || isTokenVersionStale(decoded, user)) throw new Error('unauthorized');
  }
  return userId;
};

// Active sockets per userId so multi-tab sessions track online/lastSeen accurately
const onlineUserSockets = new Map();

export const isUserOnline = (userId) => {
  if (!userId) return false;
  const set = onlineUserSockets.get(String(userId));
  return Boolean(set && set.size > 0);
};

export const getOnlineUserIds = () => Array.from(onlineUserSockets.keys());

// Chat partners per user (short TTL cache) so presence is only shared with people
// who actually have a conversation with that user, never broadcast to everyone.
const PARTNER_CACHE_TTL_MS = 30 * 1000;
const partnerCache = new Map();

export const getChatPartnerIds = async (userId) => {
  const uid = String(userId);
  const hit = partnerCache.get(uid);
  if (hit && Date.now() - hit.at < PARTNER_CACHE_TTL_MS) return hit.ids;
  const convs = await Conversation.find({ participants: uid })
    .sort({ lastMessageAt: -1 })
    .limit(500)
    .select('participants')
    .lean();
  const ids = new Set();
  for (const c of convs) {
    for (const p of c.participants || []) {
      const pid = String(p);
      if (pid !== uid) ids.add(pid);
    }
  }
  partnerCache.set(uid, { ids, at: Date.now() });
  if (partnerCache.size > 5000) partnerCache.delete(partnerCache.keys().next().value);
  return ids;
};

export const setupChatSocket = (io) => {
  // Attach optional JWT authentication to every socket connection
  // Public feed broadcasts (listing_created, etc.) remain available to guests,
  // while private chat and personal notification rooms enforce verified JWT auth.
  io.use(async (socket, next) => {
    const token =
      socket.handshake.auth?.token ||
      (socket.handshake.headers?.authorization?.startsWith('Bearer ')
        ? socket.handshake.headers.authorization.split(' ')[1]
        : null);

    // True guests (no token) connect for public feed events. A token that is present but
    // expired or revoked is rejected so the client refreshes it and reconnects as itself,
    // instead of silently becoming a guest that misses its private chat events.
    if (!token) {
      socket.userId = null;
      return next();
    }
    try {
      socket.userId = await resolveTokenUserId(token);
      return next();
    } catch {
      return next(new Error('unauthorized'));
    }
  });

  const markPendingDeliveredForUser = async (userId) => {
    try {
      // Bounded: only recent chats and a capped batch of undelivered messages per connect
      const convs = await Conversation.find({
        participants: userId,
        deletedBy: { $ne: userId },
      })
        .sort({ lastMessageAt: -1 })
        .limit(200)
        .select('_id participants')
        .lean();

      if (!convs.length) return;
      const convIds = convs.map((c) => c._id);

      const undelivered = await Message.find({
        conversation: { $in: convIds },
        sender: { $ne: userId },
        deliveredTo: { $ne: userId },
      })
        .sort({ createdAt: -1 })
        .limit(500)
        .select('_id conversation sender')
        .lean();

      if (!undelivered.length) return;

      await Message.updateMany(
        { _id: { $in: undelivered.map((m) => m._id) } },
        { $addToSet: { deliveredTo: userId } }
      );

      // Notify each affected conversation & sender that their messages were delivered
      const byConv = new Map();
      for (const m of undelivered) {
        const cid = String(m.conversation);
        if (!byConv.has(cid)) byConv.set(cid, new Set());
        byConv.get(cid).add(String(m.sender));
      }

      const deliveredAt = new Date().toISOString();
      for (const [cid, senderIds] of byConv.entries()) {
        const payload = { conversationId: cid, recipientId: String(userId), deliveredAt };
        io.to(`conv_${cid}`).emit('messages_delivered', payload);
        for (const sid of senderIds) {
          io.to(`user_${sid}`).emit('messages_delivered', payload);
        }
      }
    } catch {
      // Non-blocking delivery sync
    }
  };

  const emitPresenceToPartners = (uid, payload) => {
    getChatPartnerIds(uid)
      .then((ids) => {
        for (const pid of ids) io.to(`user_${pid}`).emit('user_presence', payload);
      })
      .catch(() => {});
  };

  const registerOnlineSocket = (socket, userId) => {
    if (!userId) return;
    const uid = String(userId);
    let set = onlineUserSockets.get(uid);
    const wasOffline = !set || set.size === 0;
    if (!set) {
      set = new Set();
      onlineUserSockets.set(uid, set);
    }
    set.add(socket.id);

    if (wasOffline) {
      const now = new Date();
      emitPresenceToPartners(uid, { userId: uid, isOnline: true, lastSeenAt: now.toISOString() });
      User.updateOne({ _id: uid }, { lastSeenAt: now }).catch(() => {});
      markPendingDeliveredForUser(uid);
    }
  };

  const unregisterOnlineSocket = (socket, userId) => {
    if (!userId) return;
    const uid = String(userId);
    const set = onlineUserSockets.get(uid);
    if (!set) return;
    set.delete(socket.id);
    if (set.size === 0) {
      onlineUserSockets.delete(uid);
      const now = new Date();
      User.updateOne({ _id: uid }, { lastSeenAt: now }).catch(() => {});
      emitPresenceToPartners(uid, { userId: uid, isOnline: false, lastSeenAt: now.toISOString() });
    }
  };

  const syncUserRoom = (socket, nextUserId) => {
    const prevId = socket.userId;
    if (prevId && prevId !== nextUserId) {
      socket.leave(`user_${prevId}`);
      // Shared device switching accounts: never keep the previous user's private chat rooms
      for (const room of [...socket.rooms]) {
        if (room.startsWith('conv_')) socket.leave(room);
      }
      unregisterOnlineSocket(socket, prevId);
    }
    socket.userId = nextUserId || null;
    if (socket.userId) {
      socket.join(`user_${socket.userId}`);
      registerOnlineSocket(socket, socket.userId);
    }
  };

  io.on('connection', (socket) => {
    if (socket.userId) {
      socket.join(`user_${socket.userId}`);
      registerOnlineSocket(socket, socket.userId);
    }

    // Allow re-authenticating socket after client logs in or logs out without page reload
    socket.on('authenticate', ({ token }) => {
      if (!token || typeof token !== 'string') {
        syncUserRoom(socket, null);
        return;
      }
      resolveTokenUserId(token)
        .then((uid) => syncUserRoom(socket, uid))
        .catch(() => syncUserRoom(socket, null));
    });

    // Query live online + lastSeen status for a set of chat partner userIds
    socket.on('presence_query', async ({ userIds } = {}) => {
      try {
        if (!socket.userId || !Array.isArray(userIds) || userIds.length === 0) return;
        // Only chat partners may see each other's presence
        const partners = await getChatPartnerIds(socket.userId);
        const cleanIds = userIds
          .filter((id) => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id) && partners.has(id))
          .slice(0, 100);
        if (!cleanIds.length) return socket.emit('presence_snapshot', {});

        const users = await User.find({ _id: { $in: cleanIds } })
          .select('_id lastSeenAt')
          .lean();

        const snapshot = {};
        for (const u of users) {
          const uid = String(u._id);
          snapshot[uid] = {
            isOnline: isUserOnline(uid),
            lastSeenAt: u.lastSeenAt ? new Date(u.lastSeenAt).toISOString() : null,
          };
        }
        socket.emit('presence_snapshot', snapshot);
      } catch {
        // Ignore query errors
      }
    });

    // Join a private conversation room ONLY if authenticated AND verified participant
    // Optional ack lets the client confirm it is (re)joined after a reconnect
    socket.on('join_conversation', async (payload = {}, ack) => {
      const reply = (result) => {
        if (typeof ack === 'function') ack(result);
      };
      try {
        const conversationId = payload?.conversationId;
        if (!conversationId || typeof conversationId !== 'string' || !socket.userId) {
          return reply({ ok: false, error: socket.userId ? 'invalid' : 'unauthorized' });
        }
        const conversation = await Conversation.findById(conversationId).select('participants').lean();
        if (!conversation) return reply({ ok: false, error: 'not_found' });

        const isParticipant = conversation.participants.some(
          (p) => p.toString() === socket.userId
        );
        if (!isParticipant) return reply({ ok: false, error: 'forbidden' });

        socket.join(`conv_${conversationId}`);
        reply({ ok: true, conversationId });
      } catch {
        reply({ ok: false, error: 'invalid' });
      }
    });

    // Leave a conversation room
    socket.on('leave_conversation', ({ conversationId }) => {
      if (conversationId && typeof conversationId === 'string') {
        socket.leave(`conv_${conversationId}`);
      }
    });

    // Real-time read receipt ack when recipient actively views a thread
    socket.on('mark_read', async ({ conversationId } = {}) => {
      try {
        if (!conversationId || typeof conversationId !== 'string' || !socket.userId) return;
        const conversation = await Conversation.findById(conversationId).select('participants').lean();
        if (!conversation) return;

        const isParticipant = conversation.participants.some(
          (p) => p.toString() === socket.userId
        );
        if (!isParticipant) return;

        const updateRes = await Message.updateMany(
          {
            conversation: conversationId,
            sender: { $ne: socket.userId },
            readBy: { $ne: socket.userId },
          },
          { $addToSet: { readBy: socket.userId, deliveredTo: socket.userId } }
        );

        await Conversation.updateOne(
          { _id: conversationId },
          { $pull: { markedUnreadBy: socket.userId } }
        );

        if ((updateRes?.modifiedCount || 0) > 0) {
          const otherId = conversation.participants
            .map((p) => p.toString())
            .find((id) => id !== socket.userId);
          const payload = {
            conversationId,
            readerId: socket.userId,
            readAt: new Date().toISOString(),
          };
          io.to(`conv_${conversationId}`).emit('messages_read', payload);
          if (otherId) {
            io.to(`user_${otherId}`).emit('messages_read', payload);
          }
        }
      } catch {
        // Ignore read ack errors
      }
    });

    // Typing indicators: only emit if socket is already an authorized member of the room
    socket.on('typing', ({ conversationId, userName }) => {
      const room = `conv_${conversationId}`;
      if (socket.userId && socket.rooms.has(room)) {
        socket.to(room).emit('user_typing', {
          conversationId,
          userId: socket.userId,
          userName: typeof userName === 'string' ? userName.slice(0, 60) : 'Member',
        });
      }
    });

    socket.on('stop_typing', ({ conversationId }) => {
      const room = `conv_${conversationId}`;
      if (socket.userId && socket.rooms.has(room)) {
        socket.to(room).emit('user_stop_typing', {
          conversationId,
          userId: socket.userId,
        });
      }
    });

    // Voice recording indicator ("recording audio...")
    socket.on('recording_voice', ({ conversationId, userName }) => {
      const room = `conv_${conversationId}`;
      if (socket.userId && socket.rooms.has(room)) {
        socket.to(room).emit('user_recording', {
          conversationId,
          userId: socket.userId,
          userName: typeof userName === 'string' ? userName.slice(0, 60) : 'Member',
        });
      }
    });

    socket.on('stop_recording_voice', ({ conversationId }) => {
      const room = `conv_${conversationId}`;
      if (socket.userId && socket.rooms.has(room)) {
        socket.to(room).emit('user_stop_recording', {
          conversationId,
          userId: socket.userId,
        });
      }
    });

    socket.on('disconnect', () => {
      if (socket.userId) {
        unregisterOnlineSocket(socket, socket.userId);
      }
    });
  });
};
