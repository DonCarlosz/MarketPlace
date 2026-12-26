import mongoose from 'mongoose';

const channelResult = () => ({
  sent: { type: Number, default: 0 },
  failed: { type: Number, default: 0 },
  expired: { type: Number, default: 0 },
});

const broadcastSchema = new mongoose.Schema(
  {
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    requestId: { type: String, required: true, unique: true },
    fingerprint: { type: String, required: true, index: true },
    title: { type: String, required: true, maxlength: 100 },
    body: { type: String, required: true, maxlength: 1000 },
    url: { type: String, default: '' },
    buttonLabel: { type: String, default: '' },
    channel: { type: String, enum: ['push', 'email', 'both'], required: true },
    isTest: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ['sending', 'completed', 'completed_with_errors', 'failed', 'interrupted'],
      default: 'sending',
    },
    activeLock: { type: String },
    recipients: {
      pushUsers: { type: Number, default: 0 },
      pushDevices: { type: Number, default: 0 },
      emailUsers: { type: Number, default: 0 },
    },
    push: channelResult(),
    email: channelResult(),
    completedAt: { type: Date, default: null },
    error: { type: String, default: '' },
  },
  { timestamps: true }
);

// Only one full broadcast can be sending at a time.
broadcastSchema.index({ activeLock: 1 }, { unique: true, partialFilterExpression: { activeLock: { $type: 'string' } } });
broadcastSchema.index({ createdAt: -1 });

export default mongoose.model('Broadcast', broadcastSchema);
