import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';
import User from '../models/User.js';
import { verifyAccessToken, isTokenVersionStale } from '../utils/token.js';

// Verify an access token and its tokenVersion (revoked by password reset). Throws on failure.
const resolveTokenAuth = async (token) => {
  const decoded = verifyAccessToken(token);
  const userId = decoded.id?.toString();
  if (!userId) throw new Error('unauthorized');
  const user = await User.findById(userId).select('tokenVersion isSuspended').lean();
  if (!user || user.isSuspended || isTokenVersionStale(decoded, user)) throw new Error('unauthorized');
  const expMs = typeof decoded.exp === 'number' ? decoded.exp * 1000 : null;
  return { userId, expMs };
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
// who actually have an active (non-declined, non-blocked) conversation with that user.
const PARTNER_CACHE_TTL_MS = 30 * 1000;
const partnerCache = new Map();

export const invalidatePartnerCache = (...userIds) => {
  for (const id of userIds) {
    if (id) partnerCache.delete(String(id));
  }
};

export const getChatPartnerIds = async (userId) => {
  const uid = String(userId);
  const hit = partnerCache.get(uid);
  if (hit && Date.now() - hit.at < PARTNER_CACHE_TTL_MS) return hit.ids;
  const [convs, selfUser] = await Promise.all([
    Conversation.find({
      participants: uid,
      status: { $ne: 'declined' },
      deletedBy: { $ne: uid },
    })
      .sort({ lastMessageAt: -1 })
      .limit(500)
      .select('participants')
      .lean(),
    User.findById(uid).select('blockedUsers').lean(),
  ]);

  const myBlocked = new Set((selfUser?.blockedUsers || []).map((b) => String(b)));
  const candidateIds = new Set();
  for (const c of convs) {
    for (const p of c.participants || []) {
      const pid = String(p);
      if (pid !== uid && !myBlocked.has(pid)) candidateIds.add(pid);
    }
  }

  // Also exclude partners who have blocked this user
  const ids = new Set(candidateIds);
  if (candidateIds.size > 0) {
    const blockers = await User.find({
      _id: { $in: Array.from(candidateIds) },
      blockedUsers: uid,
    })
      .select('_id')
      .lean();
    for (const b of blockers) ids.delete(String(b._id));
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
      socket.tokenExpMs = null;
      return next();
    }
    try {
      const { userId, expMs } = await resolveTokenAuth(token);
      socket.userId = userId;
      socket.tokenExpMs = expMs;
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

      // Notify each affected conversation & sender once (chained .to() deduplicates per socket)
      const byConv = new Map();
      for (const m of undelivered) {
        const cid = String(m.conversation);
        if (!byConv.has(cid)) byConv.set(cid, new Set());
        byConv.get(cid).add(String(m.sender));
      }

      const deliveredAt = new Date().toISOString();
      for (const [cid, senderIds] of byConv.entries()) {
        const payload = { conversationId: cid, recipientId: String(userId), deliveredAt };
        let emitter = io.to(`conv_${cid}`);
        for (const sid of senderIds) {
          emitter = emitter.to(`user_${sid}`);
        }
        emitter.emit('messages_delivered', payload);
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
    if (!userId || !socket.connected) return;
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

  const syncUserRoom = (socket, nextUserId, nextExpMs = null) => {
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
    socket.tokenExpMs = nextUserId ? nextExpMs : null;
    if (socket.userId && socket.connected) {
      socket.join(`user_${socket.userId}`);
      registerOnlineSocket(socket, socket.userId);
    }
  };

  // Rejects actions if the socket's access token has expired and prompts client to refresh
  const ensureActiveAuth = (socket) => {
    if (!socket.userId) return false;
    if (socket.tokenExpMs && Date.now() >= socket.tokenExpMs) {
      syncUserRoom(socket, null, null);
      socket.emit('auth_expired');
      return false;
    }
    return true;
  };

  io.on('connection', (socket) => {
    socket._authSeq = 0;

    if (socket.userId) {
      socket.join(`user_${socket.userId}`);
      registerOnlineSocket(socket, socket.userId);
    }

    // Allow re-authenticating socket after client logs in, refreshes token, or logs out without page reload
    socket.on('authenticate', (rawPayload, ack) => {
      const reply = (result) => {
        if (typeof ack === 'function') ack(result);
      };
      try {
        const { token } = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
        const seq = ++socket._authSeq;
        if (!token || typeof token !== 'string') {
          syncUserRoom(socket, null, null);
          return reply({ ok: true, authenticated: false });
        }
        resolveTokenAuth(token)
          .then(({ userId, expMs }) => {
            if (!socket.connected || socket._authSeq !== seq) {
              return reply({ ok: false, error: 'stale' });
            }
            syncUserRoom(socket, userId, expMs);
            reply({ ok: true, authenticated: true, userId });
          })
          .catch(() => {
            if (socket._authSeq === seq) syncUserRoom(socket, null, null);
            reply({ ok: false, error: 'unauthorized' });
          });
      } catch {
        reply({ ok: false, error: 'invalid' });
      }
    });

    // Query live online + lastSeen status for a set of chat partner userIds
    socket.on('presence_query', async (rawPayload) => {
      try {
        if (!ensureActiveAuth(socket)) return;
        const { userIds } = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
        if (!Array.isArray(userIds) || userIds.length === 0) return;
        const activeUserId = socket.userId;
        // Only non-blocked chat partners may see each other's presence
        const partners = await getChatPartnerIds(activeUserId);
        if (!socket.connected || socket.userId !== activeUserId) return;
        const cleanIds = userIds
          .filter((id) => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id) && partners.has(id))
          .slice(0, 100);
        if (!cleanIds.length) return socket.emit('presence_snapshot', {});

        const users = await User.find({ _id: { $in: cleanIds } })
          .select('_id lastSeenAt')
          .lean();
        if (!socket.connected || socket.userId !== activeUserId) return;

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
    socket.on('join_conversation', async (rawPayload, ack) => {
      const reply = (result) => {
        if (typeof ack === 'function') ack(result);
      };
      try {
        const payload = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
        const conversationId = payload.conversationId;
        if (!ensureActiveAuth(socket)) {
          return reply({ ok: false, error: 'unauthorized' });
        }
        if (!conversationId || typeof conversationId !== 'string') {
          return reply({ ok: false, error: 'invalid' });
        }
        const activeUserId = socket.userId;
        const authSeq = socket._authSeq;
        const conversation = await Conversation.findById(conversationId).select('participants').lean();
        if (!socket.connected || socket.userId !== activeUserId || socket._authSeq !== authSeq) {
          return reply({ ok: false, error: 'unauthorized' });
        }
        if (!conversation) return reply({ ok: false, error: 'not_found' });

        const isParticipant = conversation.participants.some(
          (p) => p.toString() === activeUserId
        );
        if (!isParticipant) return reply({ ok: false, error: 'forbidden' });

        socket.join(`conv_${conversationId}`);
        reply({ ok: true, conversationId });
      } catch {
        reply({ ok: false, error: 'invalid' });
      }
    });

    // Leave a conversation room
    socket.on('leave_conversation', (rawPayload) => {
      try {
        const { conversationId } = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
        if (conversationId && typeof conversationId === 'string') {
          socket.leave(`conv_${conversationId}`);
        }
      } catch {
        // Ignore malformed payload
      }
    });

    // Real-time read receipt ack when recipient actively views a thread
    socket.on('mark_read', async (rawPayload) => {
      try {
        if (!ensureActiveAuth(socket)) return;
        const { conversationId } = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
        if (!conversationId || typeof conversationId !== 'string') return;
        const activeUserId = socket.userId;
        const conversation = await Conversation.findById(conversationId).select('participants').lean();
        if (!conversation || !socket.connected || socket.userId !== activeUserId) return;

        const isParticipant = conversation.participants.some(
          (p) => p.toString() === activeUserId
        );
        if (!isParticipant) return;

        const updateRes = await Message.updateMany(
          {
            conversation: conversationId,
            sender: { $ne: activeUserId },
            readBy: { $ne: activeUserId },
          },
          { $addToSet: { readBy: activeUserId, deliveredTo: activeUserId } }
        );

        await Conversation.updateOne(
          { _id: conversationId },
          { $pull: { markedUnreadBy: activeUserId } }
        );

        if ((updateRes?.modifiedCount || 0) > 0) {
          const otherId = conversation.participants
            .map((p) => p.toString())
            .find((id) => id !== activeUserId);
          const payload = {
            conversationId,
            readerId: activeUserId,
            readAt: new Date().toISOString(),
          };
          const emitter = otherId
            ? io.to(`conv_${conversationId}`).to(`user_${otherId}`)
            : io.to(`conv_${conversationId}`);
          emitter.emit('messages_read', payload);
        }
      } catch {
        // Ignore read ack errors
      }
    });

    // Typing indicators: only emit if socket is already an authorized member of the room
    socket.on('typing', (rawPayload) => {
      try {
        if (!ensureActiveAuth(socket)) return;
        const { conversationId, userName } = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
        if (!conversationId || typeof conversationId !== 'string') return;
        const room = `conv_${conversationId}`;
        if (socket.rooms.has(room)) {
          socket.to(room).emit('user_typing', {
            conversationId,
            userId: socket.userId,
            userName: typeof userName === 'string' ? userName.slice(0, 60) : 'Member',
          });
        }
      } catch {
        // Ignore malformed payload
      }
    });

    socket.on('stop_typing', (rawPayload) => {
      try {
        if (!ensureActiveAuth(socket)) return;
        const { conversationId } = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
        if (!conversationId || typeof conversationId !== 'string') return;
        const room = `conv_${conversationId}`;
        if (socket.rooms.has(room)) {
          socket.to(room).emit('user_stop_typing', {
            conversationId,
            userId: socket.userId,
          });
        }
      } catch {
        // Ignore malformed payload
      }
    });

    // Voice recording indicator ("recording audio...")
    socket.on('recording_voice', (rawPayload) => {
      try {
        if (!ensureActiveAuth(socket)) return;
        const { conversationId, userName } = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
        if (!conversationId || typeof conversationId !== 'string') return;
        const room = `conv_${conversationId}`;
        if (socket.rooms.has(room)) {
          socket.to(room).emit('user_recording', {
            conversationId,
            userId: socket.userId,
            userName: typeof userName === 'string' ? userName.slice(0, 60) : 'Member',
          });
        }
      } catch {
        // Ignore malformed payload
      }
    });

    socket.on('stop_recording_voice', (rawPayload) => {
      try {
        if (!ensureActiveAuth(socket)) return;
        const { conversationId } = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
        if (!conversationId || typeof conversationId !== 'string') return;
        const room = `conv_${conversationId}`;
        if (socket.rooms.has(room)) {
          socket.to(room).emit('user_stop_recording', {
            conversationId,
            userId: socket.userId,
          });
        }
      } catch {
        // Ignore malformed payload
      }
    });

    socket.on('disconnect', () => {
      socket._authSeq += 1;
      if (socket.userId) {
        unregisterOnlineSocket(socket, socket.userId);
      }
    });
  });
};
