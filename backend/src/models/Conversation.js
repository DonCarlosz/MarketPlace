import mongoose from 'mongoose';

const conversationSchema = new mongoose.Schema(
  {
    participants: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
      },
    ],
    listing: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Listing',
      required: true,
    },
    // Stable key for one buyer/seller pair on one listing: "<listingId>:<userIdA>:<userIdB>"
    // (user ids sorted). Backed by a unique index so the same product chat can never be stored twice.
    threadKey: {
      type: String,
    },
    // Snapshot of the listing so the chat still shows a title, price and photo if the listing is deleted
    listingSnapshot: {
      title: { type: String, default: '' },
      price: { type: Number },
      priceType: { type: String },
      image: { type: String, default: '' },
    },
    // Set when the listing behind this chat is deleted. The chat itself is kept.
    listingRemovedAt: {
      type: Date,
    },
    lastMessage: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Message',
    },
    lastMessageAt: {
      type: Date,
      default: Date.now,
    },
    // TikTok-style message request acceptance & anti-spam
    status: {
      type: String,
      enum: ['pending', 'accepted', 'declined'],
      default: 'pending',
    },
    initiator: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    receiver: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    senderMessageCount: {
      type: Number,
      default: 0,
    },
    // Per-user WhatsApp-style chat deletion (hides chat for deleting user & clears old messages for them)
    deletedBy: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    clearedAt: {
      type: Map,
      of: Date,
      default: {},
    },
    // Per-user WhatsApp-style pin & manual mark-as-unread state
    pinnedBy: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    markedUnreadBy: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

conversationSchema.pre('validate', function () {
  const uniqueIds = new Set(
    (this.participants || []).filter(Boolean).map((p) => (p._id || p).toString())
  );
  if (uniqueIds.size < 2) {
    throw new Error('A conversation must have two distinct users.');
  }
  if (
    this.initiator &&
    this.receiver &&
    (this.initiator._id || this.initiator).toString() ===
      (this.receiver._id || this.receiver).toString()
  ) {
    throw new Error('Users cannot start a conversation with themselves.');
  }
});

conversationSchema.index({ participants: 1, listing: 1 });
conversationSchema.index({ listing: 1, status: 1, lastMessageAt: -1 });
conversationSchema.index({ lastMessageAt: -1 });
conversationSchema.index({ receiver: 1, status: 1 });
// Inbox query: conversations for one participant, newest activity first.
conversationSchema.index({ participants: 1, lastMessageAt: -1 });
// One chat per buyer, seller and listing. The partial filter means older chats that do not
// have a threadKey yet are skipped, so existing duplicates can never stop this index from
// building on startup. Run backend/scripts/mergeDuplicateConversations.js to merge old
// duplicates and backfill threadKey on older chats.
conversationSchema.index(
  { threadKey: 1 },
  { unique: true, partialFilterExpression: { threadKey: { $type: 'string' } }, name: 'threadKey_unique' }
);

/**
 * Build the threadKey for a listing and two user ids. Returns null when the input is incomplete
 * or both ids are the same user.
 */
export const buildThreadKey = (listingId, userA, userB) => {
  if (!listingId || !userA || !userB) return null;
  const a = (userA._id || userA).toString();
  const b = (userB._id || userB).toString();
  if (a === b) return null;
  const [first, second] = [a, b].sort();
  return `${(listingId._id || listingId).toString()}:${first}:${second}`;
};

/** Build a listing snapshot to store on a conversation. */
export const buildListingSnapshot = (listing) => {
  if (!listing) return undefined;
  const firstImage = Array.isArray(listing.images) ? listing.images.find((img) => img?.url) : null;
  return {
    title: typeof listing.title === 'string' ? listing.title.slice(0, 200) : '',
    price: Number.isFinite(Number(listing.price)) ? Number(listing.price) : undefined,
    priceType: listing.priceType || undefined,
    image: firstImage?.url || '',
  };
};

const Conversation = mongoose.model('Conversation', conversationSchema);

// Mongoose builds indexes in the background and swallows failures. Log them clearly so a
// failed index build never goes unnoticed, and never crash startup because of it.
Conversation.on('index', (err) => {
  if (!err) return;
  if (err.code === 11000 || /duplicate key/i.test(err.message || '')) {
    console.error(
      '[Conversation] Could not build the unique threadKey index because duplicate chats share a threadKey. ' +
        'The server keeps running. Take a database backup, then run "npm run merge:conversations" ' +
        '(dry run) and "npm run merge:conversations -- --apply" from the backend folder.'
    );
  } else {
    console.error(`[Conversation] Index build failed: ${err.message}`);
  }
});

export default Conversation;
