import mongoose from 'mongoose';

const messageSchema = new mongoose.Schema(
  {
    conversation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
      required: true,
      index: true,
    },
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    content: {
      type: String,
      required: [true, 'Message text is required'],
      trim: true,
      maxlength: [2000, 'Message cannot exceed 2000 characters'],
    },
    messageType: {
      type: String,
      enum: ['text', 'offer', 'meetup_proposal', 'voice', 'system', 'logistics_card'],
      default: 'text',
    },
    offer: {
      type: new mongoose.Schema(
        {
          amount: { type: Number, default: 0 },
          status: {
            type: String,
            enum: ['pending', 'accepted', 'declined', 'countered'],
            default: 'pending',
          },
          counterAmount: { type: Number, default: 0 },
          isCounter: { type: Boolean, default: false },
          previousAmount: { type: Number, default: 0 },
          note: { type: String, default: '' },
        },
        { _id: false }
      ),
      default: undefined,
    },
    voice: {
      type: new mongoose.Schema(
        {
          url: { type: String, default: '' },
          duration: { type: Number, default: 0 },
          mimeType: { type: String, default: 'audio/webm' },
          waveform: [{ type: Number }],
          playedBy: [
            {
              type: mongoose.Schema.Types.ObjectId,
              ref: 'User',
            },
          ],
        },
        { _id: false }
      ),
      default: undefined,
    },
    meetup: {
      type: new mongoose.Schema(
        {
          spotName: { type: String, default: '' },
          spotType: { type: String, default: '' },
          address: { type: String, default: '' },
          spaceTag: { type: String, default: '' },
          plainDescription: { type: String, default: '' },
          mapUrl: { type: String, default: '' },
          distance: { type: String, default: '' },
          lat: { type: Number },
          lng: { type: Number },
          notes: { type: String, default: '' },
          // G16: proposals are answered by the other person, then either side can check in
          status: { type: String, enum: ['proposed', 'accepted', 'declined'], default: undefined },
          respondedAt: { type: Date, default: undefined },
          scheduledFor: { type: Date, default: undefined },
          arrivals: {
            type: [
              {
                _id: false,
                user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
                name: { type: String, default: '' },
                arrivedAt: { type: Date, default: Date.now },
              },
            ],
            default: undefined,
          },
        },
        { _id: false }
      ),
      default: undefined,
    },
    // Server-hydrated snapshot of a vetted oBuy logistics partner shared into a chat
    logisticsCard: {
      type: new mongoose.Schema(
        {
          partnerId: { type: mongoose.Schema.Types.ObjectId, ref: 'LogisticsPartner', default: null },
          name: { type: String, default: '' },
          contactPerson: { type: String, default: '' },
          badgeLabel: { type: String, default: 'oBuy Vetted' },
          serviceScope: { type: String, enum: ['local', 'interstate', 'both'], default: 'local' },
          baseState: { type: String, default: '' },
          baseCity: { type: String, default: '' },
          phone: { type: String, default: '' },
          secondaryPhone: { type: String, default: '' },
          whatsapp: { type: String, default: '' },
          officeAddress: { type: String, default: '' },
          priceGuide: { type: String, default: '' },
          vehicleTypes: { type: [String], default: [] },
        },
        { _id: false }
      ),
      default: undefined,
    },
    replyTo: {
      type: new mongoose.Schema(
        {
          messageId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Message',
            default: null,
          },
          senderId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null,
          },
          senderName: { type: String, default: '' },
          content: { type: String, default: '' },
          messageType: { type: String, default: 'text' },
        },
        { _id: false }
      ),
      default: undefined,
    },
    reactions: [
      {
        user: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'User',
          required: true,
        },
        emoji: {
          type: String,
          required: true,
          maxlength: 12,
        },
      },
    ],
    editedAt: {
      type: Date,
      default: null,
    },
    deletedFor: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    deletedForEveryone: {
      type: Boolean,
      default: false,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    deliveredTo: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    readBy: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    // G11: server-side anti-scam hint (non-blocking). Shown as a calm banner to both participants.
    safetyFlag: {
      type: new mongoose.Schema(
        {
          level: { type: String, enum: ['caution', 'high'] },
          reasons: { type: [String], default: [] },
          message: { type: String, default: '' },
        },
        { _id: false }
      ),
      default: undefined,
    },
    // Client-generated id for optimistic sends; makes retries idempotent
    clientTempId: {
      type: String,
      default: undefined,
    },
  },
  {
    timestamps: true,
  }
);

messageSchema.index({ conversation: 1, createdAt: 1 });
// Unread-count aggregation filters by conversation, sender, and readBy.
messageSchema.index({ conversation: 1, sender: 1, readBy: 1 });
// Idempotent sends: one message per sender + clientTempId (legacy messages without one are skipped)
messageSchema.index(
  { sender: 1, clientTempId: 1 },
  { unique: true, partialFilterExpression: { clientTempId: { $type: 'string', $gt: '' } } }
);

const Message = mongoose.model('Message', messageSchema);
export default Message;
