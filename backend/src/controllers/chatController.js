import Conversation, { buildThreadKey, buildListingSnapshot } from '../models/Conversation.js';
import Message from '../models/Message.js';
import Listing from '../models/Listing.js';
import User from '../models/User.js';
import Media from '../models/Media.js';
import { getSmartSafeMeetupSpots } from '../services/safePlacesService.js';
import { sendPushToUser } from '../services/pushService.js';
import { deleteMediaAssets } from '../services/mediaStorageService.js';
import { isSafeImageUrl } from '../utils/sanitize.js';
import { isUserOnline } from '../sockets/chatSocket.js';
import { scoreChatMessage, toSafetyFlag } from '../utils/chatSafety.js';
import { touchListingActivity } from '../services/listingLifecycleService.js';
import {
  sanitizeMeetupInput,
  canRespondToMeetup,
  canCheckIn,
  buildArrivalText,
} from '../services/meetupService.js';

const ALLOWED_REACTION_EMOJIS = new Set(['👍', '❤️', '😂', '🤝', '🙏', '🔥', '😮', '😢']);
const EDIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

const sanitizeWaveform = (raw) => {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  return raw
    .slice(0, 32)
    .map((v) => {
      const n = Number(v);
      if (!Number.isFinite(n)) return 0.25;
      return Math.round(Math.max(0.08, Math.min(1, n)) * 100) / 100;
    });
};

// Strict anti-self-messaging helper: ensures every conversation has two distinct users
const getDistinctOtherParticipantId = (conversation, currentUserId) => {
  if (!conversation || !Array.isArray(conversation.participants) || !currentUserId) return null;
  const selfStr = currentUserId.toString();
  const uniqueIds = [
    ...new Set(conversation.participants.filter(Boolean).map((p) => (p._id || p).toString())),
  ];
  if (uniqueIds.length < 2) return null;
  if (
    conversation.initiator &&
    conversation.receiver &&
    (conversation.initiator._id || conversation.initiator).toString() ===
      (conversation.receiver._id || conversation.receiver).toString()
  ) {
    return null;
  }
  const other = uniqueIds.find((id) => id !== selfStr);
  return other && other !== selfStr ? other : null;
};

// Helper to emit real-time WhatsApp-style notification + closed-app Web Push to the recipient
const emitUserNotification = (io, recipientId, payload) => {
  if (!recipientId) return;
  if (io) {
    io.to(`user_${recipientId.toString()}`).emit('new_message_notification', payload);
  }
  const title = payload.isRequest
    ? `New Message Request from ${payload.senderName || 'oBuy Member'}`
    : payload.senderName || 'New oBuy Message';
  const listingPrefix = payload.listingTitle ? `${payload.listingTitle}: ` : '';
  sendPushToUser(recipientId, {
    title,
    body: `${listingPrefix}${payload.preview || 'New message on oBuy'}`,
    url: payload.conversationId ? `/messages?conversationId=${payload.conversationId}` : '/messages',
    tag: payload.conversationId ? `obuy-chat-${payload.conversationId}` : 'obuy-chat',
  }).catch(() => {});
};

// @desc    Get unread messages & pending message requests summary for current user
// @route   GET /api/chat/unread-count
export const getUnreadSummary = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const conversations = await Conversation.find({
      participants: userId,
      deletedBy: { $ne: userId },
      status: { $ne: 'declined' },
    })
      .select('_id status receiver clearedAt markedUnreadBy')
      .lean();

    const convIds = conversations.map((c) => c._id);
    const pendingRequests = conversations.filter(
      (c) => c.status === 'pending' && c.receiver?.toString() === userId.toString()
    ).length;

    let unreadMessages = 0;
    if (convIds.length > 0) {
      unreadMessages = await Message.countDocuments({
        conversation: { $in: convIds },
        sender: { $ne: userId },
        readBy: { $ne: userId },
        deletedFor: { $ne: userId },
      });
    }

    const markedUnreadCount = conversations.filter(
      (c) =>
        Array.isArray(c.markedUnreadBy) &&
        c.markedUnreadBy.some((id) => id.toString() === userId.toString())
    ).length;

    const totalUnread =
      unreadMessages > 0
        ? unreadMessages
        : markedUnreadCount > 0
          ? markedUnreadCount
          : pendingRequests;

    res.json({
      success: true,
      unreadMessages,
      pendingRequests,
      markedUnreadCount,
      totalUnread,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get all conversations for the authenticated user (with per-thread unread counts, pin & presence)
// @route   GET /api/chat/conversations
export const getConversations = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const userIdStr = userId.toString();
    const rawLimit = Number.parseInt(req.query.limit, 10);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 200) : 100;
    const baseFilter = { participants: userId, deletedBy: { $ne: userId } };
    const withPopulate = (q) =>
      q
        .populate('participants', 'name avatar location isVerified lastSeenAt')
        .populate('listing', 'title price priceType mode images status location preferredMeetup seller acceptsOffers minimumOfferPrice')
        .populate('lastMessage')
        .populate('initiator', 'name avatar')
        .populate('receiver', 'name avatar')
        .lean();

    // Newest chats (bounded) plus every pinned chat, so a pinned old thread is never cut off
    const [recent, pinned] = await Promise.all([
      withPopulate(Conversation.find(baseFilter).sort({ lastMessageAt: -1 }).limit(limit + 1)),
      withPopulate(Conversation.find({ ...baseFilter, pinnedBy: userId }).limit(50)),
    ]);
    const hasMoreConversations = recent.length > limit;
    const seen = new Set();
    const conversations = [...pinned, ...recent.slice(0, limit)].filter((c) => {
      const key = String(c._id);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    // Filter out any malformed/legacy self-conversation so a user can never see or message themselves
    const validConversations = conversations.filter((c) =>
      Boolean(getDistinctOtherParticipantId(c, userId))
    );

    const convIds = validConversations.map((c) => c._id);
    const unreadMap = new Map();
    if (convIds.length > 0) {
      const counts = await Message.aggregate([
        {
          $match: {
            conversation: { $in: convIds },
            sender: { $ne: userId },
            readBy: { $ne: userId },
            deletedFor: { $ne: userId },
          },
        },
        {
          $group: {
            _id: '$conversation',
            count: { $sum: 1 },
          },
        },
      ]);
      counts.forEach((row) => unreadMap.set(row._id.toString(), row.count));
    }

    // Chats with an offer still waiting for an answer (drives the "Offer pending" chip)
    const pendingOfferSet = new Set();
    if (convIds.length > 0) {
      const pendingOfferConvIds = await Message.distinct('conversation', {
        conversation: { $in: convIds },
        messageType: 'offer',
        'offer.status': 'pending',
        deletedForEveryone: { $ne: true },
        deletedFor: { $ne: userId },
      });
      pendingOfferConvIds.forEach((id) => pendingOfferSet.add(id.toString()));
    }

    const enriched = validConversations
      .map((c) => {
        const partner = (c.participants || []).find(
          (p) => (p?._id || p)?.toString() !== userIdStr
        );
        const partnerId = (partner?._id || partner)?.toString() || null;
        const isPinned =
          Array.isArray(c.pinnedBy) && c.pinnedBy.some((id) => id.toString() === userIdStr);
        const isMarkedUnread =
          Array.isArray(c.markedUnreadBy) &&
          c.markedUnreadBy.some((id) => id.toString() === userIdStr);

        return {
          ...c,
          unreadCount: unreadMap.get(c._id.toString()) || 0,
          hasPendingOffer: pendingOfferSet.has(c._id.toString()),
          listingRemoved: !c.listing || Boolean(c.listingRemovedAt),
          isPinned,
          isMarkedUnread,
          partnerPresence: partnerId
            ? {
                isOnline: isUserOnline(partnerId),
                lastSeenAt: partner?.lastSeenAt ? new Date(partner.lastSeenAt).toISOString() : null,
              }
            : { isOnline: false, lastSeenAt: null },
        };
      })
      .sort((a, b) => {
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        return new Date(b.lastMessageAt || 0).getTime() - new Date(a.lastMessageAt || 0).getTime();
      });

    res.json({
      success: true,
      conversations: enriched,
      hasMore: hasMoreConversations,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Count the current user's visible product chats with another user (used by the profile Message button)
// @route   GET /api/chat/with/:userId
export const getConversationsWithUser = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const otherId = req.params.userId;
    if (!/^[a-f0-9]{24}$/i.test(otherId || '') || otherId === userId.toString()) {
      return res.json({ success: true, count: 0 });
    }
    const conversations = await Conversation.find({
      participants: { $all: [userId, otherId] },
      deletedBy: { $ne: userId },
    })
      .select('_id status receiver')
      .lean();
    // Match the inbox: declined requests are hidden from the person who declined them
    const visible = conversations.filter(
      (c) => !(c.status === 'declined' && c.receiver?.toString() === userId.toString())
    );
    res.json({ success: true, count: visible.length });
  } catch (error) {
    next(error);
  }
};

// @desc    Get or create conversation for a listing
// @route   POST /api/chat/conversations
export const createOrGetConversation = async (req, res, next) => {
  try {
    const { listingId } = req.body;

    if (!listingId) {
      return res.status(400).json({ success: false, message: 'listingId is required' });
    }

    const listing = await Listing.findById(listingId);
    if (!listing) {
      return res.status(404).json({ success: false, message: 'Listing not found' });
    }

    if (!listing.seller) {
      return res.status(400).json({
        success: false,
        message: 'This listing has no active seller account to message.',
      });
    }

    if (listing.seller.toString() === req.user._id.toString()) {
      return res.status(400).json({
        success: false,
        message: 'You cannot initiate a conversation on your own listing',
      });
    }

    const [currentUser, sellerUser] = await Promise.all([
      User.findById(req.user._id),
      User.findById(listing.seller),
    ]);

    if (!sellerUser) {
      return res.status(404).json({
        success: false,
        message: 'Seller account is no longer available.',
      });
    }

    const isBlocked =
      currentUser?.blockedUsers?.some((id) => id.toString() === listing.seller.toString()) ||
      sellerUser?.blockedUsers?.some((id) => id.toString() === req.user._id.toString());

    if (isBlocked) {
      return res.status(403).json({
        success: false,
        message: 'Unable to message this user because one of you has blocked the other.',
        blocked: true,
      });
    }

    const buyerId = req.user._id;
    const sellerId = listing.seller;
    const threadKey = buildThreadKey(listing._id, buyerId, sellerId);
    if (!threadKey) {
      return res.status(400).json({ success: false, message: 'Users cannot start a conversation with themselves.' });
    }

    // 1. Existing chat for this buyer, seller and listing (keyed chats first, then older chats
    //    created before threadKey existed).
    let existing = await Conversation.findOne({ threadKey }).select('_id deletedBy').lean();
    if (!existing) {
      existing = await Conversation.findOne({
        listing: listing._id,
        participants: { $all: [buyerId, sellerId] },
      })
        .sort({ createdAt: 1 })
        .select('_id deletedBy threadKey')
        .lean();
      if (existing && !existing.threadKey) {
        // Backfill the key on the older chat. If a duplicate already holds it, keep going safely.
        await Conversation.updateOne({ _id: existing._id, threadKey: { $exists: false } }, { $set: { threadKey } }).catch(
          (err) => {
            if (err?.code !== 11000) throw err;
          }
        );
      }
    }

    let conversationId = existing?._id || null;

    if (!conversationId) {
      // 2. Skip the request step if the seller has already accepted chats with this buyer.
      const alreadyAccepted = await Conversation.exists({
        participants: { $all: [buyerId, sellerId] },
        status: 'accepted',
      });

      // 3. Create atomically. The unique threadKey index makes a double tap return the same chat.
      const insertDoc = {
        participants: [buyerId, sellerId],
        listing: listing._id,
        initiator: buyerId,
        receiver: sellerId,
        status: alreadyAccepted ? 'accepted' : 'pending',
        senderMessageCount: 0,
        listingSnapshot: buildListingSnapshot(listing),
        lastMessageAt: new Date(),
      };
      try {
        const upserted = await Conversation.findOneAndUpdate(
          { threadKey },
          { $setOnInsert: insertDoc },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        )
          .select('_id')
          .lean();
        conversationId = upserted?._id || null;
      } catch (err) {
        if (err?.code !== 11000) throw err;
        const winner = await Conversation.findOne({ threadKey }).select('_id').lean();
        conversationId = winner?._id || null;
      }
    } else if (
      Array.isArray(existing.deletedBy) &&
      existing.deletedBy.some((id) => id.toString() === buyerId.toString())
    ) {
      // Restore conversation in this user's inbox if they reopen it from the listing page
      await Conversation.updateOne({ _id: conversationId }, { $pull: { deletedBy: buyerId } });
    }

    if (!conversationId) {
      return res.status(500).json({ success: false, message: 'Could not open this conversation. Please try again.' });
    }

    const conversation = await Conversation.findById(conversationId)
      .populate('participants', 'name avatar location isVerified')
      .populate('listing', 'title price priceType mode images status location preferredMeetup seller acceptsOffers minimumOfferPrice')
      .populate('lastMessage')
      .populate('initiator', 'name avatar')
      .populate('receiver', 'name avatar');

    res.json({
      success: true,
      conversation,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get messages for a conversation
// @route   GET /api/chat/conversations/:id/messages
const MESSAGE_PAGE_DEFAULT = 50;
const MESSAGE_PAGE_MAX = 200;
const parseCursorDate = (val) => {
  if (typeof val !== 'string' || !val) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
};
export const parseMessagePageQuery = (query = {}) => {
  const rawLimit = Number.parseInt(query.limit, 10);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, MESSAGE_PAGE_MAX) : MESSAGE_PAGE_DEFAULT;
  const before = parseCursorDate(query.before);
  const after = before ? null : parseCursorDate(query.after);
  return { limit, before, after };
};

export const getMessages = async (req, res, next) => {
  try {
    const conversation = await Conversation.findById(req.params.id)
      .populate('participants', 'name avatar location isVerified lastSeenAt')
      .populate('listing', 'title price priceType mode images status location preferredMeetup seller acceptsOffers minimumOfferPrice')
      .populate('lastMessage')
      .populate('initiator', 'name avatar')
      .populate('receiver', 'name avatar');

    if (!conversation) {
      return res.status(404).json({ success: false, message: 'Conversation not found' });
    }

    const isParticipant = conversation.participants.some(
      (p) => (p._id || p).toString() === req.user._id.toString()
    );

    if (!isParticipant) {
      return res.status(403).json({ success: false, message: 'Unauthorized access to conversation' });
    }

    const otherParticipantId = getDistinctOtherParticipantId(conversation, req.user._id);
    if (!otherParticipantId) {
      return res.status(400).json({
        success: false,
        message: 'Self-messaging conversations are not allowed.',
      });
    }

    const userIdStr = req.user._id.toString();
    const userClearedAt = conversation.clearedAt?.get
      ? conversation.clearedAt.get(userIdStr)
      : conversation.clearedAt?.[userIdStr];

    const messageFilter = {
      conversation: req.params.id,
      deletedFor: { $ne: req.user._id },
    };
    if (userClearedAt) {
      messageFilter.createdAt = { $gt: new Date(userClearedAt) };
    }

    // Cursor pagination: default returns the newest page in chronological order.
    //   ?before=<iso>  older page (scroll-up history)
    //   ?after=<iso>   incremental catch-up of newer messages
    const { limit, before, after } = parseMessagePageQuery(req.query);
    const createdAtFilter = { ...(messageFilter.createdAt || {}) };
    if (before) createdAtFilter.$lt = before;
    if (after) createdAtFilter.$gt = userClearedAt && new Date(userClearedAt) > after ? new Date(userClearedAt) : after;
    if (Object.keys(createdAtFilter).length) messageFilter.createdAt = createdAtFilter;

    const pageDocs = await Message.find(messageFilter)
      .populate('sender', 'name avatar')
      .sort({ createdAt: after ? 1 : -1 })
      .limit(limit + 1)
      .lean();
    const hasMore = pageDocs.length > limit;
    const pageSlice = hasMore ? pageDocs.slice(0, limit) : pageDocs;
    const messages = after ? pageSlice : pageSlice.reverse();
    const oldestCursor = messages.length ? new Date(messages[0].createdAt).toISOString() : null;
    const newestCursor = messages.length ? new Date(messages[messages.length - 1].createdAt).toISOString() : null;

    // Count unread messages BEFORE marking read so frontend can render an "X Unread Messages" divider cleanly
    const unreadMessageIds = messages
      .filter(
        (m) =>
          (m.sender?._id || m.sender)?.toString() !== userIdStr &&
          !(m.readBy || []).some((id) => id.toString() === userIdStr)
      )
      .map((m) => m._id.toString());

    // Mark unread incoming messages in this thread as delivered & read (skip for history pages)
    const readUpdate = before
      ? { modifiedCount: 0 }
      : await Message.updateMany(
          {
            conversation: req.params.id,
            sender: { $ne: req.user._id },
            readBy: { $ne: req.user._id },
          },
          { $addToSet: { readBy: req.user._id, deliveredTo: req.user._id } }
        );

    // Clear manual mark-as-unread flag when user opens thread
    if (
      Array.isArray(conversation.markedUnreadBy) &&
      conversation.markedUnreadBy.some((id) => id.toString() === userIdStr)
    ) {
      await Conversation.updateOne(
        { _id: conversation._id },
        { $pull: { markedUnreadBy: req.user._id } }
      );
    }

    // Emit live read receipt to sender so their ticks turn colored immediately
    if ((readUpdate?.modifiedCount || 0) > 0) {
      const io = req.app.get('io');
      if (io) {
        const readPayload = {
          conversationId: req.params.id,
          readerId: userIdStr,
          readAt: new Date().toISOString(),
        };
        io.to(`conv_${req.params.id}`).emit('messages_read', readPayload);
        io.to(`user_${otherParticipantId}`).emit('messages_read', readPayload);
      }
    }

    const partnerObj = (conversation.participants || []).find(
      (p) => (p?._id || p)?.toString() === otherParticipantId
    );
    const partnerPresence = {
      isOnline: isUserOnline(otherParticipantId),
      lastSeenAt: partnerObj?.lastSeenAt ? new Date(partnerObj.lastSeenAt).toISOString() : null,
    };

    const convObj = conversation.toObject ? conversation.toObject() : conversation;
    convObj.isPinned =
      Array.isArray(conversation.pinnedBy) &&
      conversation.pinnedBy.some((id) => id.toString() === userIdStr);
    convObj.isMarkedUnread = false;
    convObj.partnerPresence = partnerPresence;

    res.json({
      success: true,
      messages,
      conversation: convObj,
      unreadMessageIds,
      partnerPresence,
      hasMore,
      oldestCursor,
      newestCursor,
      pageSize: limit,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Send a message via HTTP endpoint (with 5-message anti-spam limit, reply quotes, offer enforcement, and blocking check)
// @route   POST /api/chat/conversations/:id/messages
export const sendMessage = async (req, res, next) => {
  try {
    let { content, text, messageType = 'text', offer, meetup, voice, replyToId, clientTempId } = req.body;
    content = typeof content === 'string' ? content : typeof text === 'string' ? text : '';
    const conversationId = req.params.id;

    const validMessageTypes = ['text', 'offer', 'meetup_proposal', 'voice'];
    if (!validMessageTypes.includes(messageType)) {
      messageType = 'text';
    }

    const conversation = await Conversation.findById(conversationId).populate('listing');
    if (!conversation) {
      return res.status(404).json({ success: false, message: 'Conversation not found' });
    }

    const isParticipant = conversation.participants.some(
      (p) => p.toString() === req.user._id.toString()
    );

    if (!isParticipant) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    // Idempotent retries: a resend with the same clientTempId returns the original message
    const cleanTempId =
      typeof clientTempId === 'string' && clientTempId.trim() ? clientTempId.trim().slice(0, 80) : null;
    const respondWithExisting = async () => {
      if (!cleanTempId) return false;
      const existing = await Message.findOne({ sender: req.user._id, clientTempId: cleanTempId })
        .populate('sender', 'name avatar')
        .lean();
      if (!existing || String(existing.conversation) !== String(conversationId)) return false;
      res.status(200).json({
        success: true,
        duplicate: true,
        message: { ...existing, clientTempId: cleanTempId },
        conversationStatus: conversation.status,
        senderMessageCount: conversation.senderMessageCount,
      });
      return true;
    };
    if (await respondWithExisting()) return;

    // Enforce real offer rules (acceptsOffers & minimumOfferPrice)
    let cleanOffer = undefined;
    let cleanVoice = undefined;
    if (messageType === 'offer') {
      const amount = Number(offer?.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({ success: false, message: 'Offer amount must be a valid positive number' });
      }
      const listing = conversation.listing;
      if (listing) {
        if (listing.seller?.toString() === req.user._id.toString()) {
          return res.status(400).json({
            success: false,
            message: 'Sellers cannot submit buyer offers on their own listing. Use Counter on an incoming offer.',
          });
        }
        if (listing.acceptsOffers === false) {
          return res.status(400).json({
            success: false,
            message: 'This listing has a fixed price and does not accept price offers.',
          });
        }
        if (listing.minimumOfferPrice > 0 && amount < listing.minimumOfferPrice) {
          return res.status(400).json({
            success: false,
            message: `Auto-declined: your offer is below the seller's minimum acceptable price of ₦${Number(
              listing.minimumOfferPrice
            ).toLocaleString()}.`,
          });
        }
      }
      cleanOffer = {
        amount,
        note: typeof offer?.note === 'string' ? offer.note.trim().slice(0, 300) : '',
        status: 'pending',
        isCounter: false,
        previousAmount: 0,
      };
      if (!content.trim()) {
        content = `Price Offer: ₦${amount.toLocaleString()}${cleanOffer.note ? ` ("${cleanOffer.note}")` : ''}`;
      }
    } else if (messageType === 'meetup_proposal') {
      if (!meetup?.spotName || typeof meetup.spotName !== 'string' || !meetup.spotName.trim()) {
        return res.status(400).json({ success: false, message: 'Meetup spot name is required' });
      }
      meetup = sanitizeMeetupInput(meetup);
      if (!content.trim()) {
        content = `Suggested Public Meetup: ${meetup.spotName}${meetup.address ? ` (${meetup.address})` : ''}`;
      }
    } else if (messageType === 'voice') {
      if (!voice?.url || !isSafeImageUrl(voice.url)) {
        return res.status(400).json({ success: false, message: 'Valid voice note URL is required.' });
      }
      const rawDur = Number(voice.duration);
      const duration = Number.isFinite(rawDur) ? Math.max(1, Math.min(300, Math.round(rawDur))) : 1;
      cleanVoice = {
        url: voice.url.trim(),
        duration,
        mimeType: typeof voice.mimeType === 'string' ? voice.mimeType.slice(0, 60) : 'audio/webm',
        waveform: sanitizeWaveform(voice.waveform),
        playedBy: [],
      };
      content = `Voice message (${Math.floor(duration / 60)}:${String(duration % 60).padStart(2, '0')})`;
    }

    if (!content || !content.trim()) {
      return res.status(400).json({ success: false, message: 'Message content cannot be empty' });
    }

    const otherParticipantId = getDistinctOtherParticipantId(conversation, req.user._id);
    if (!otherParticipantId) {
      return res.status(400).json({
        success: false,
        message: 'You cannot send messages to yourself.',
      });
    }

    const [currentUser, otherUser] = await Promise.all([
      User.findById(req.user._id),
      User.findById(otherParticipantId),
    ]);

    if (!otherUser) {
      return res.status(404).json({
        success: false,
        message: 'The other participant in this conversation is no longer available.',
      });
    }

    const isBlocked =
      currentUser?.blockedUsers?.some((id) => id.toString() === otherParticipantId.toString()) ||
      otherUser?.blockedUsers?.some((id) => id.toString() === req.user._id.toString());

    if (isBlocked) {
      return res.status(403).json({
        success: false,
        message: 'You cannot send messages to this user because of block settings.',
        blocked: true,
      });
    }

    // Message request acceptance & 5-message anti-spam limit
    const currentUserIdStr = req.user._id.toString();
    const isInitiator = conversation.initiator
      ? conversation.initiator.toString() === currentUserIdStr
      : false;

    if (conversation.status === 'pending') {
      if (isInitiator) {
        if ((conversation.senderMessageCount || 0) >= 5) {
          return res.status(403).json({
            success: false,
            message:
              'Message limit reached (5/5). Waiting for the recipient to accept your message request.',
            limitReached: true,
          });
        }
        conversation.senderMessageCount = (conversation.senderMessageCount || 0) + 1;
      } else {
        conversation.status = 'accepted';
      }
    } else if (conversation.status === 'declined') {
      return res.status(403).json({
        success: false,
        message: 'This message request has been declined.',
        declined: true,
      });
    }

    // Optional Reply-To quote snapshot (must belong to same conversation)
    let cleanReplyTo = undefined;
    if (replyToId && typeof replyToId === 'string' && /^[a-f0-9]{24}$/i.test(replyToId)) {
      const targetMsg = await Message.findOne({
        _id: replyToId,
        conversation: conversationId,
        deletedFor: { $ne: req.user._id },
      })
        .populate('sender', 'name')
        .lean();

      if (targetMsg) {
        const snippet = targetMsg.deletedForEveryone
          ? 'This message was deleted'
          : targetMsg.messageType === 'voice'
            ? `Voice message (${Math.floor((targetMsg.voice?.duration || 0) / 60)}:${String((targetMsg.voice?.duration || 0) % 60).padStart(2, '0')})`
            : targetMsg.messageType === 'offer'
              ? `Price Offer: ₦${Number(targetMsg.offer?.amount || 0).toLocaleString()}`
              : targetMsg.messageType === 'meetup_proposal'
                ? `Meetup: ${targetMsg.meetup?.spotName || 'Safe Public Spot'}`
                : (targetMsg.content || '').slice(0, 160);

        cleanReplyTo = {
          messageId: targetMsg._id,
          senderId: targetMsg.sender?._id || targetMsg.sender || null,
          senderName: targetMsg.sender?.name || 'Member',
          content: snippet,
          messageType: targetMsg.messageType || 'text',
        };
      }
    }

    const recipientIsOnline = isUserOnline(otherParticipantId);
    const initialDeliveredTo = recipientIsOnline ? [req.user._id, otherParticipantId] : [req.user._id];

    // G11: anti-scam scoring on typed text (never blocks delivery)
    const safetyFlag =
      messageType === 'text'
        ? toSafetyFlag(scoreChatMessage(content, { senderCreatedAt: currentUser?.createdAt }))
        : null;

    let message;
    try {
      message = await Message.create({
        conversation: conversationId,
        sender: req.user._id,
        content: content.trim().slice(0, 2000),
        messageType,
        ...(safetyFlag ? { safetyFlag } : {}),
        offer: cleanOffer,
        meetup: messageType === 'meetup_proposal' ? meetup : undefined,
        voice: cleanVoice,
        replyTo: cleanReplyTo,
        deliveredTo: initialDeliveredTo,
        readBy: [req.user._id],
        ...(cleanTempId ? { clientTempId: cleanTempId } : {}),
      });
    } catch (createErr) {
      // Two identical retries raced past the pre-check: the unique index kept only one
      if (createErr?.code === 11000 && (await respondWithExisting())) return;
      throw createErr;
    }

    conversation.lastMessage = message._id;
    conversation.lastMessageAt = new Date();
    // Re-surface the conversation in both participants' inboxes whenever a fresh message arrives
    if (Array.isArray(conversation.deletedBy) && conversation.deletedBy.length > 0) {
      conversation.deletedBy = [];
    }
    if (Array.isArray(conversation.markedUnreadBy) && conversation.markedUnreadBy.length > 0) {
      conversation.markedUnreadBy = conversation.markedUnreadBy.filter(
        (id) => id.toString() !== currentUserIdStr
      );
    }
    await conversation.save();

    // A seller replying about their own goods listing counts as listing activity (G10)
    const listingSellerId = conversation.listing?.seller?._id || conversation.listing?.seller;
    if (listingSellerId && String(listingSellerId) === currentUserIdStr) {
      touchListingActivity(conversation.listing._id, req.user._id);
    }

    const populatedDoc = await Message.findById(message._id).populate('sender', 'name avatar');
    const populatedMessage = populatedDoc.toObject();
    if (cleanTempId) {
      populatedMessage.clientTempId = cleanTempId;
    }

    const io = req.app.get('io');
    if (io) {
      io.to(`conv_${conversationId}`).emit('receive_message', populatedMessage);
      if (conversation.status === 'accepted') {
        io.to(`conv_${conversationId}`).emit('conversation_accepted', { conversationId });
      }
      emitUserNotification(io, otherParticipantId, {
        conversationId: conversation._id.toString(),
        message: populatedMessage,
        senderId: req.user._id.toString(),
        senderName: currentUser?.name || 'oBuy Member',
        senderAvatar: currentUser?.avatar || '',
        listingTitle: conversation.listing?.title || 'oBuy Listing',
        preview: populatedMessage.content,
        messageType,
        isRequest: conversation.status === 'pending' && isInitiator,
        createdAt: populatedMessage.createdAt,
      });
    }

    res.status(201).json({
      success: true,
      message: populatedMessage,
      safetyWarning: safetyFlag,
      conversationStatus: conversation.status,
      senderMessageCount: conversation.senderMessageCount,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Accept a message request (Recipient ONLY - prevents initiator bypass)
// @route   PATCH /api/chat/conversations/:id/accept
export const acceptConversation = async (req, res, next) => {
  try {
    const conversation = await Conversation.findById(req.params.id);

    if (!conversation) {
      return res.status(404).json({ success: false, message: 'Conversation not found' });
    }

    const userIdStr = req.user._id.toString();
    const isParticipant = conversation.participants.some((p) => p.toString() === userIdStr);

    if (!isParticipant) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    // Only the recipient (non-initiator) can accept a pending message request
    if (conversation.initiator && conversation.initiator.toString() === userIdStr) {
      return res.status(403).json({
        success: false,
        message: 'Only the recipient can accept a pending message request.',
      });
    }

    conversation.status = 'accepted';
    await conversation.save();

    const io = req.app.get('io');
    if (io) {
      io.to(`conv_${conversation._id}`).emit('conversation_accepted', {
        conversationId: conversation._id,
      });
    }

    res.json({
      success: true,
      message: 'Message request accepted',
      conversation,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Decline a message request (Recipient ONLY)
// @route   PATCH /api/chat/conversations/:id/decline
export const declineConversation = async (req, res, next) => {
  try {
    const conversation = await Conversation.findById(req.params.id);

    if (!conversation) {
      return res.status(404).json({ success: false, message: 'Conversation not found' });
    }

    const userIdStr = req.user._id.toString();
    const isParticipant = conversation.participants.some((p) => p.toString() === userIdStr);

    if (!isParticipant) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    if (conversation.initiator && conversation.initiator.toString() === userIdStr) {
      return res.status(403).json({
        success: false,
        message: 'Only the recipient can decline a pending message request.',
      });
    }

    conversation.status = 'declined';
    await conversation.save();

    const io = req.app.get('io');
    if (io) {
      io.to(`conv_${conversation._id}`).emit('conversation_declined', {
        conversationId: conversation._id,
      });
    }

    res.json({
      success: true,
      message: 'Message request declined',
      conversation,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    WhatsApp-style delete conversation from user's inbox (Primary or Requests)
// @route   DELETE /api/chat/conversations/:id
export const deleteConversation = async (req, res, next) => {
  try {
    const conversation = await Conversation.findById(req.params.id);

    if (!conversation) {
      return res.status(404).json({ success: false, message: 'Conversation not found' });
    }

    const userId = req.user._id;
    const userIdStr = userId.toString();
    const isParticipant = conversation.participants.some((p) => p.toString() === userIdStr);

    if (!isParticipant) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    // Mark unread messages as read for this user so unread badges update immediately
    await Message.updateMany(
      {
        conversation: conversation._id,
        sender: { $ne: userId },
        readBy: { $ne: userId },
      },
      { $addToSet: { readBy: userId } }
    );

    // Record per-user soft deletion + clearedAt timestamp
    const existingDeleted = new Set((conversation.deletedBy || []).map((id) => id.toString()));
    existingDeleted.add(userIdStr);
    conversation.deletedBy = Array.from(existingDeleted);
    if (!conversation.clearedAt) {
      conversation.clearedAt = new Map();
    }
    conversation.clearedAt.set(userIdStr, new Date());

    // If all participants have deleted the chat, physically purge messages, voice media, and conversation
    const allDeleted = conversation.participants.every((p) => existingDeleted.has(p.toString()));
    if (allDeleted) {
      const voiceMsgs = await Message.find({
        conversation: conversation._id,
        messageType: 'voice',
        'voice.url': { $exists: true },
      })
        .select('voice.url sender')
        .lean();

      await Promise.all([
        Message.deleteMany({ conversation: conversation._id }),
        Conversation.deleteOne({ _id: conversation._id }),
        Promise.allSettled(
          voiceMsgs
            .filter((m) => m.voice?.url && m.sender)
            .map((m) => deleteMediaAssets([m.voice.url], { ownerId: m.sender }))
        ),
      ]);
    } else {
      await conversation.save();
    }

    res.json({
      success: true,
      message: 'Conversation deleted from your inbox.',
      conversationId: req.params.id,
      purged: allDeleted,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Block a user
// @route   POST /api/chat/block/:userId
export const blockUser = async (req, res, next) => {
  try {
    const targetUserId = req.params.userId;

    if (targetUserId === req.user._id.toString()) {
      return res.status(400).json({ success: false, message: 'You cannot block yourself' });
    }

    const targetExists = await User.exists({ _id: targetUserId });
    if (!targetExists) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    await User.findByIdAndUpdate(req.user._id, {
      $addToSet: { blockedUsers: targetUserId },
    });

    res.json({
      success: true,
      message: 'User has been blocked.',
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Unblock a user
// @route   POST /api/chat/unblock/:userId
export const unblockUser = async (req, res, next) => {
  try {
    const targetUserId = req.params.userId;

    await User.findByIdAndUpdate(req.user._id, {
      $pull: { blockedUsers: targetUserId },
    });

    res.json({
      success: true,
      message: 'User has been unblocked.',
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get all users blocked by the current user
// @route   GET /api/chat/blocked-users
export const getBlockedUsers = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).populate('blockedUsers', 'name avatar');
    res.json({
      success: true,
      blockedUsers: user.blockedUsers || [],
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Accept, decline or counter an in-chat price offer (Counterparty ONLY, pending ONLY)
// @route   PATCH /api/chat/messages/:id/offer
export const respondToOffer = async (req, res, next) => {
  try {
    const { action, counterAmount } = req.body;
    const messageId = req.params.id;

    if (!['accept', 'decline', 'counter'].includes(action)) {
      return res.status(400).json({ success: false, message: 'Invalid action' });
    }

    const message = await Message.findById(messageId);
    if (!message || message.messageType !== 'offer') {
      return res.status(404).json({ success: false, message: 'Offer message not found' });
    }

    const conversation = await Conversation.findById(message.conversation).populate('listing', 'title');
    const userIdStr = req.user._id.toString();
    const isParticipant = conversation?.participants.some((p) => p.toString() === userIdStr);
    if (!isParticipant) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    // Security check: offer sender cannot accept/decline/counter their own offer!
    if (message.sender.toString() === userIdStr) {
      return res.status(403).json({
        success: false,
        message: 'You cannot respond to your own price offer.',
      });
    }

    let parsedCounter = 0;
    if (action === 'counter') {
      parsedCounter = Number(counterAmount);
      if (!Number.isFinite(parsedCounter) || parsedCounter <= 0) {
        return res.status(400).json({ success: false, message: 'Valid counter-offer amount is required' });
      }
    }

    // Atomic state transition: only ONE response can ever win for a pending offer, even when
    // both tabs or a double tap fire at the same time. Legacy offers with no status count as pending.
    const offerUpdate =
      action === 'accept'
        ? { 'offer.status': 'accepted' }
        : action === 'decline'
          ? { 'offer.status': 'declined' }
          : { 'offer.status': 'countered', 'offer.counterAmount': parsedCounter };
    const claimed = await Message.findOneAndUpdate(
      {
        _id: message._id,
        conversation: conversation._id,
        messageType: 'offer',
        sender: { $ne: req.user._id },
        $or: [{ 'offer.status': 'pending' }, { 'offer.status': { $exists: false } }, { 'offer.status': null }],
      },
      { $set: offerUpdate },
      { new: true }
    );
    if (!claimed) {
      const current = await Message.findById(message._id).select('offer.status').lean();
      return res.status(409).json({
        success: false,
        message: `This offer has already been ${current?.offer?.status || 'answered'}.`,
        status: current?.offer?.status || null,
      });
    }

    const otherParticipantId = conversation.participants.find((p) => p.toString() !== userIdStr);
    const actingUser = await User.findById(req.user._id).select('name avatar').lean();
    const previousAmount = Number(claimed.offer?.amount) || 0;

    const populatedMessage = await Message.findById(message._id).populate('sender', 'name avatar');

    let populatedCounterMsg = null;
    let populatedSystemMsg = null;

    if (action === 'counter') {
      // Send a BRAND NEW pending offer message FROM the counter-bidder at the bottom of the chat
      // so the counterparty can immediately Accept, Counter, or Decline without scrolling back up!
      const counterNote =
        typeof req.body.note === 'string' ? req.body.note.trim().slice(0, 300) : '';
      const counterMsg = await Message.create({
        conversation: conversation._id,
        sender: req.user._id,
        content: `Counter-Offer: ₦${parsedCounter.toLocaleString()}${counterNote ? ` ("${counterNote}")` : ''}`,
        messageType: 'offer',
        offer: {
          amount: parsedCounter,
          status: 'pending',
          isCounter: true,
          previousAmount,
          note: counterNote,
        },
        readBy: [req.user._id],
      });
      populatedCounterMsg = await Message.findById(counterMsg._id).populate('sender', 'name avatar');
      conversation.lastMessage = counterMsg._id;
    } else {
      const actionText =
        action === 'accept'
          ? `Offer of ₦${previousAmount.toLocaleString()} was accepted!`
          : `Offer of ₦${previousAmount.toLocaleString()} was declined.`;

      const systemMsg = await Message.create({
        conversation: conversation._id,
        sender: req.user._id,
        content: actionText,
        messageType: 'system',
        readBy: [req.user._id],
      });
      populatedSystemMsg = await Message.findById(systemMsg._id).populate('sender', 'name avatar');
      conversation.lastMessage = systemMsg._id;
    }

    conversation.lastMessageAt = new Date();
    if (conversation.status === 'pending') {
      conversation.status = 'accepted';
    }
    await conversation.save();

    const io = req.app.get('io');
    const latestMsg = populatedCounterMsg || populatedSystemMsg;
    if (io) {
      io.to(`conv_${conversation._id}`).emit('offer_updated', populatedMessage);
      if (latestMsg) {
        io.to(`conv_${conversation._id}`).emit('receive_message', latestMsg);
        emitUserNotification(io, otherParticipantId, {
          conversationId: conversation._id.toString(),
          message: latestMsg,
          senderId: userIdStr,
          senderName: actingUser?.name || 'oBuy Member',
          senderAvatar: actingUser?.avatar || '',
          listingTitle: conversation.listing?.title || 'oBuy Listing',
          preview: latestMsg.content,
          messageType: latestMsg.messageType,
          isRequest: false,
          createdAt: latestMsg.createdAt,
        });
      }
    }

    res.json({
      success: true,
      message: populatedMessage,
      counterMessage: populatedCounterMsg,
      systemMessage: populatedSystemMsg,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Suggest smart geo-AI safe public meetup spots based on location & item bulkiness
// @route   POST /api/chat/suggest-safe-spots
export const suggestSafeMeetupSpots = async (req, res, next) => {
  try {
    const { lat, lng, city, neighborhood, listingId } = req.body;
    const userCity =
      typeof city === 'string' && city.trim()
        ? city.trim().slice(0, 80)
        : req.user?.location?.city || 'Lagos';

    const spots = await getSmartSafeMeetupSpots({
      lat: lat && Number.isFinite(Number(lat)) ? Number(lat) : null,
      lng: lng && Number.isFinite(Number(lng)) ? Number(lng) : null,
      city: userCity,
      neighborhood:
        typeof neighborhood === 'string'
          ? neighborhood.trim().slice(0, 80)
          : req.user?.location?.neighborhood || '',
      listingId,
    });

    res.json({
      success: true,
      spots,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Explicitly mark all messages in a conversation as read & broadcast live read receipt
// @route   PATCH /api/chat/conversations/:id/read
export const markConversationRead = async (req, res, next) => {
  try {
    const conversation = await Conversation.findById(req.params.id).select('participants').lean();
    if (!conversation) {
      return res.status(404).json({ success: false, message: 'Conversation not found' });
    }
    const userIdStr = req.user._id.toString();
    const isParticipant = conversation.participants.some((p) => p.toString() === userIdStr);
    if (!isParticipant) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    const updateRes = await Message.updateMany(
      {
        conversation: req.params.id,
        sender: { $ne: req.user._id },
        readBy: { $ne: req.user._id },
      },
      { $addToSet: { readBy: req.user._id, deliveredTo: req.user._id } }
    );

    await Conversation.updateOne(
      { _id: req.params.id },
      { $pull: { markedUnreadBy: req.user._id } }
    );

    if ((updateRes?.modifiedCount || 0) > 0) {
      const io = req.app.get('io');
      const otherId = conversation.participants
        .map((p) => p.toString())
        .find((id) => id !== userIdStr);
      if (io) {
        const payload = {
          conversationId: req.params.id,
          readerId: userIdStr,
          readAt: new Date().toISOString(),
        };
        io.to(`conv_${req.params.id}`).emit('messages_read', payload);
        if (otherId) io.to(`user_${otherId}`).emit('messages_read', payload);
      }
    }

    res.json({ success: true, modifiedCount: updateRes?.modifiedCount || 0 });
  } catch (error) {
    next(error);
  }
};

// @desc    Pin or unpin a conversation for the current user
// @route   PATCH /api/chat/conversations/:id/pin
export const togglePinConversation = async (req, res, next) => {
  try {
    const conversation = await Conversation.findById(req.params.id);
    if (!conversation) {
      return res.status(404).json({ success: false, message: 'Conversation not found' });
    }
    const userIdStr = req.user._id.toString();
    const isParticipant = conversation.participants.some((p) => p.toString() === userIdStr);
    if (!isParticipant) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    const alreadyPinned = (conversation.pinnedBy || []).some((id) => id.toString() === userIdStr);
    const nextPinned = typeof req.body?.pinned === 'boolean' ? req.body.pinned : !alreadyPinned;
    if (nextPinned) {
      await Conversation.updateOne({ _id: conversation._id }, { $addToSet: { pinnedBy: req.user._id } });
    } else {
      await Conversation.updateOne({ _id: conversation._id }, { $pull: { pinnedBy: req.user._id } });
    }

    res.json({
      success: true,
      conversationId: req.params.id,
      isPinned: nextPinned,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Toggle manual Mark-as-Unread dot for the current user
// @route   PATCH /api/chat/conversations/:id/unread
export const toggleMarkUnread = async (req, res, next) => {
  try {
    const conversation = await Conversation.findById(req.params.id);
    if (!conversation) {
      return res.status(404).json({ success: false, message: 'Conversation not found' });
    }
    const userIdStr = req.user._id.toString();
    const isParticipant = conversation.participants.some((p) => p.toString() === userIdStr);
    if (!isParticipant) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    const alreadyUnread = (conversation.markedUnreadBy || []).some(
      (id) => id.toString() === userIdStr
    );
    const nextUnread = typeof req.body?.unread === 'boolean' ? req.body.unread : !alreadyUnread;

    if (nextUnread) {
      await Conversation.updateOne(
        { _id: conversation._id },
        { $addToSet: { markedUnreadBy: req.user._id } }
      );
    } else {
      await Conversation.updateOne(
        { _id: conversation._id },
        { $pull: { markedUnreadBy: req.user._id } }
      );
      // Also clear any unread incoming messages if user explicitly chose "Mark as read"
      await Message.updateMany(
        {
          conversation: conversation._id,
          sender: { $ne: req.user._id },
          readBy: { $ne: req.user._id },
        },
        { $addToSet: { readBy: req.user._id, deliveredTo: req.user._id } }
      );
    }

    res.json({
      success: true,
      conversationId: req.params.id,
      isMarkedUnread: nextUnread,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Edit a recent text message (sender only, within 15 minutes)
// @route   PATCH /api/chat/messages/:id
export const editMessage = async (req, res, next) => {
  try {
    const newContent = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!newContent) {
      return res.status(400).json({ success: false, message: 'Message content cannot be empty' });
    }

    const message = await Message.findById(req.params.id);
    if (!message || message.deletedForEveryone) {
      return res.status(404).json({ success: false, message: 'Message not found' });
    }

    const userIdStr = req.user._id.toString();
    if (message.sender.toString() !== userIdStr) {
      return res.status(403).json({ success: false, message: 'You can only edit your own messages' });
    }
    if (message.messageType !== 'text') {
      return res.status(400).json({ success: false, message: 'Only text messages can be edited' });
    }
    if (Date.now() - new Date(message.createdAt).getTime() > EDIT_WINDOW_MS) {
      return res.status(400).json({
        success: false,
        message: 'Messages can only be edited within 15 minutes of sending.',
      });
    }

    message.content = newContent.slice(0, 2000);
    message.editedAt = new Date();
    // Re-score edits so a harmless message cannot be edited into a scam ask unnoticed
    const sender = await User.findById(req.user._id).select('createdAt').lean();
    const safetyFlag = toSafetyFlag(scoreChatMessage(message.content, { senderCreatedAt: sender?.createdAt }));
    message.safetyFlag = safetyFlag || undefined;
    await message.save();

    const populated = await Message.findById(message._id).populate('sender', 'name avatar');
    const io = req.app.get('io');
    if (io) {
      io.to(`conv_${message.conversation}`).emit('message_updated', populated);
    }

    res.json({ success: true, message: populated });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete message for me OR unsend for everyone
// @route   DELETE /api/chat/messages/:id
export const deleteMessage = async (req, res, next) => {
  try {
    const scope = req.query.scope === 'everyone' || req.body?.scope === 'everyone' ? 'everyone' : 'me';
    const message = await Message.findById(req.params.id);
    if (!message) {
      return res.status(404).json({ success: false, message: 'Message not found' });
    }

    const conversation = await Conversation.findById(message.conversation).select('participants lastMessage');
    if (!conversation) {
      return res.status(404).json({ success: false, message: 'Conversation not found' });
    }

    const userIdStr = req.user._id.toString();
    const isParticipant = conversation.participants.some((p) => p.toString() === userIdStr);
    if (!isParticipant) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    if (scope === 'me') {
      await Message.updateOne(
        { _id: message._id },
        { $addToSet: { deletedFor: req.user._id } }
      );
      return res.json({
        success: true,
        scope: 'me',
        messageId: message._id.toString(),
        conversationId: conversation._id.toString(),
      });
    }

    // Scope: everyone (sender only)
    if (message.sender.toString() !== userIdStr) {
      return res.status(403).json({
        success: false,
        message: 'You can only unsend your own messages for everyone.',
      });
    }

    const voiceUrlToClean = message.messageType === 'voice' ? message.voice?.url : null;
    message.deletedForEveryone = true;
    message.deletedAt = new Date();
    message.content = 'This message was deleted';
    message.reactions = [];
    if (message.messageType === 'voice') {
      message.voice = { url: '', duration: 0, mimeType: 'audio/webm', waveform: [], playedBy: [] };
    }
    await message.save();

    if (voiceUrlToClean) {
      deleteMediaAssets([voiceUrlToClean], { ownerId: message.sender }).catch(() => {});
    }

    const populated = await Message.findById(message._id).populate('sender', 'name avatar');
    const io = req.app.get('io');
    if (io) {
      const payload = {
        conversationId: conversation._id.toString(),
        message: populated,
      };
      io.to(`conv_${conversation._id}`).emit('message_deleted', payload);
      conversation.participants.forEach((p) => {
        io.to(`user_${p.toString()}`).emit('message_deleted', payload);
      });
    }

    res.json({
      success: true,
      scope: 'everyone',
      message: populated,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Toggle quick emoji reaction on a message
// @route   POST /api/chat/messages/:id/react
export const toggleReaction = async (req, res, next) => {
  try {
    const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim() : '';
    if (!ALLOWED_REACTION_EMOJIS.has(emoji)) {
      return res.status(400).json({ success: false, message: 'Unsupported reaction emoji' });
    }

    const message = await Message.findById(req.params.id);
    if (!message || message.deletedForEveryone) {
      return res.status(404).json({ success: false, message: 'Message not found' });
    }

    const conversation = await Conversation.findById(message.conversation).select('participants').lean();
    const userIdStr = req.user._id.toString();
    const isParticipant = conversation?.participants?.some((p) => p.toString() === userIdStr);
    if (!isParticipant) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    const existingIdx = (message.reactions || []).findIndex(
      (r) => (r.user?._id || r.user)?.toString() === userIdStr
    );

    if (existingIdx >= 0) {
      if (message.reactions[existingIdx].emoji === emoji) {
        message.reactions.splice(existingIdx, 1);
      } else {
        message.reactions[existingIdx].emoji = emoji;
      }
    } else {
      message.reactions.push({ user: req.user._id, emoji });
    }

    await message.save();

    const populated = await Message.findById(message._id).populate('sender', 'name avatar');
    const io = req.app.get('io');
    if (io) {
      io.to(`conv_${message.conversation}`).emit('message_updated', populated);
    }

    res.json({ success: true, message: populated });
  } catch (error) {
    next(error);
  }
};

// @desc    Mark a voice message as listened/played by the current user
// @route   PATCH /api/chat/messages/:id/played
export const markVoicePlayed = async (req, res, next) => {
  try {
    const message = await Message.findById(req.params.id);
    if (!message || message.messageType !== 'voice' || message.deletedForEveryone) {
      return res.status(404).json({ success: false, message: 'Voice message not found' });
    }

    const conversation = await Conversation.findById(message.conversation).select('participants').lean();
    const userIdStr = req.user._id.toString();
    const isParticipant = conversation?.participants?.some((p) => p.toString() === userIdStr);
    if (!isParticipant) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    await Message.updateOne(
      { _id: message._id },
      { $addToSet: { 'voice.playedBy': req.user._id, readBy: req.user._id, deliveredTo: req.user._id } }
    );

    const populated = await Message.findById(message._id).populate('sender', 'name avatar');
    const io = req.app.get('io');
    if (io) {
      io.to(`conv_${message.conversation}`).emit('message_updated', populated);
    }

    res.json({ success: true, message: populated });
  } catch (error) {
    next(error);
  }
};

// ---------------------------------------------------------------------------
// G16: Safe meetup answers and arrival check-in
// ---------------------------------------------------------------------------

const MEETUP_ERROR = {
  not_found: [404, 'Meetup proposal not found.'],
  own_proposal: [403, 'The other person answers your meetup suggestion.'],
  already_answered: [409, 'This meetup suggestion has already been answered.'],
  not_accepted: [400, 'Check in is available once the meetup is accepted.'],
  already_arrived: [409, 'You already checked in for this meetup.'],
};

const sendMeetupError = (res, code) => {
  const [status, message] = MEETUP_ERROR[code] || [400, 'Could not update this meetup.'];
  return res.status(status).json({ success: false, code, message });
};

const loadMeetupContext = async (req) => {
  const message = await Message.findById(req.params.id);
  if (!message || message.messageType !== 'meetup_proposal' || message.deletedForEveryone) return { message: null };
  const conversation = await Conversation.findById(message.conversation).populate('listing', 'title seller');
  const userIdStr = req.user._id.toString();
  const isParticipant = conversation?.participants.some((p) => p.toString() === userIdStr);
  return { message, conversation, isParticipant, userIdStr };
};

// @desc    Accept or decline a meetup suggestion (the receiver only)
// @route   PATCH /api/chat/messages/:id/meetup   body: { action: 'accept' | 'decline' }
export const respondToMeetup = async (req, res, next) => {
  try {
    const action = req.body?.action;
    if (!['accept', 'decline'].includes(action)) {
      return res.status(400).json({ success: false, message: 'Invalid action' });
    }
    const { message, conversation, isParticipant, userIdStr } = await loadMeetupContext(req);
    if (!message) return sendMeetupError(res, 'not_found');
    if (!isParticipant) return res.status(403).json({ success: false, message: 'Unauthorized' });
    const check = canRespondToMeetup(message, req.user._id);
    if (!check.ok) return sendMeetupError(res, check.code);

    const nextStatus = action === 'accept' ? 'accepted' : 'declined';
    // Atomic: one answer wins even with a double tap or two open tabs
    const claimed = await Message.findOneAndUpdate(
      {
        _id: message._id,
        sender: { $ne: req.user._id },
        $or: [{ 'meetup.status': 'proposed' }, { 'meetup.status': { $exists: false } }, { 'meetup.status': null }],
      },
      { $set: { 'meetup.status': nextStatus, 'meetup.respondedAt': new Date() } },
      { new: true }
    );
    if (!claimed) return sendMeetupError(res, 'already_answered');

    const actingUser = await User.findById(req.user._id).select('name avatar').lean();
    const spot = message.meetup?.spotName || 'the meetup spot';
    const systemMsg = await Message.create({
      conversation: conversation._id,
      sender: req.user._id,
      content: action === 'accept' ? `Meetup confirmed at ${spot}` : `Meetup at ${spot} was declined`,
      messageType: 'system',
      readBy: [req.user._id],
    });
    conversation.lastMessage = systemMsg._id;
    conversation.lastMessageAt = new Date();
    if (conversation.status === 'pending') conversation.status = 'accepted';
    await conversation.save();

    const populatedMessage = await Message.findById(message._id).populate('sender', 'name avatar');
    const populatedSystem = await Message.findById(systemMsg._id).populate('sender', 'name avatar');
    const io = req.app.get('io');
    const otherParticipantId = conversation.participants.find((p) => p.toString() !== userIdStr);
    if (io) {
      io.to(`conv_${conversation._id}`).emit('message_updated', populatedMessage);
      io.to(`conv_${conversation._id}`).emit('receive_message', populatedSystem);
    }
    emitUserNotification(io, otherParticipantId, {
      conversationId: conversation._id.toString(),
      message: populatedSystem,
      senderId: userIdStr,
      senderName: actingUser?.name || 'oBuy Member',
      senderAvatar: actingUser?.avatar || '',
      listingTitle: conversation.listing?.title || 'oBuy Listing',
      preview: populatedSystem.content,
      messageType: 'system',
      isRequest: false,
      createdAt: populatedSystem.createdAt,
    });

    res.json({ success: true, message: populatedMessage, systemMessage: populatedSystem });
  } catch (error) {
    next(error);
  }
};

// @desc    "I've arrived" check-in on an accepted meetup (either side, once each)
// @route   POST /api/chat/messages/:id/arrived
export const checkInMeetup = async (req, res, next) => {
  try {
    const { message, conversation, isParticipant, userIdStr } = await loadMeetupContext(req);
    if (!message) return sendMeetupError(res, 'not_found');
    if (!isParticipant) return res.status(403).json({ success: false, message: 'Unauthorized' });
    const check = canCheckIn(message, req.user._id);
    if (!check.ok) return sendMeetupError(res, check.code);

    const actingUser = await User.findById(req.user._id).select('name avatar').lean();
    const firstName = String(actingUser?.name || 'oBuy member').split(' ')[0];
    const arrivedAt = new Date();
    const claimed = await Message.findOneAndUpdate(
      { _id: message._id, 'meetup.status': 'accepted', 'meetup.arrivals.user': { $ne: req.user._id } },
      { $push: { 'meetup.arrivals': { user: req.user._id, name: firstName, arrivedAt } } },
      { new: true }
    );
    if (!claimed) return sendMeetupError(res, 'already_arrived');

    const systemMsg = await Message.create({
      conversation: conversation._id,
      sender: req.user._id,
      content: buildArrivalText(firstName, message.meetup),
      messageType: 'system',
      readBy: [req.user._id],
    });
    conversation.lastMessage = systemMsg._id;
    conversation.lastMessageAt = arrivedAt;
    await conversation.save();

    const populatedMessage = await Message.findById(message._id).populate('sender', 'name avatar');
    const populatedSystem = await Message.findById(systemMsg._id).populate('sender', 'name avatar');
    const io = req.app.get('io');
    const otherParticipantId = conversation.participants.find((p) => p.toString() !== userIdStr);
    if (io) {
      io.to(`conv_${conversation._id}`).emit('message_updated', populatedMessage);
      io.to(`conv_${conversation._id}`).emit('receive_message', populatedSystem);
    }
    emitUserNotification(io, otherParticipantId, {
      conversationId: conversation._id.toString(),
      message: populatedSystem,
      senderId: userIdStr,
      senderName: actingUser?.name || 'oBuy Member',
      senderAvatar: actingUser?.avatar || '',
      listingTitle: conversation.listing?.title || 'oBuy Listing',
      preview: populatedSystem.content,
      messageType: 'system',
      isRequest: false,
      createdAt: populatedSystem.createdAt,
    });

    res.json({ success: true, arrivedAt, message: populatedMessage, systemMessage: populatedSystem });
  } catch (error) {
    next(error);
  }
};
