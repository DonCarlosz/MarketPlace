import mongoose from 'mongoose';

// Per-key throttle state for OTP sends/verification and email+IP scoped login backoff.
const authThrottleSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  count: { type: Number, default: 0 },
  windowStart: { type: Date, default: null },
  lockUntil: { type: Date, default: null },
  lockStreak: { type: Number, default: 0 },
  lastSentAt: { type: Date, default: null },
  sendCount: { type: Number, default: 0 },
  sendWindowStart: { type: Date, default: null },
  expireAt: { type: Date, required: true, expires: 0 },
});

const AuthThrottle = mongoose.model('AuthThrottle', authThrottleSchema);
export default AuthThrottle;
