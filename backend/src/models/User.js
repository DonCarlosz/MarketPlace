import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Please enter your name'],
      trim: true,
      maxlength: [60, 'Name cannot exceed 60 characters'],
    },
    email: {
      type: String,
      required: [true, 'Please enter your email'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please enter a valid email address'],
    },
    password: {
      type: String,
      required: [true, 'Please enter a password'],
      minlength: [8, 'Password must be at least 8 characters'],
      select: false,
    },
    phone: {
      type: String,
      trim: true,
      default: '',
    },
    avatar: {
      type: String,
      default: '',
    },
    coverImage: {
      type: String,
      default: '',
    },
    bio: {
      type: String,
      maxlength: [300, 'Bio cannot exceed 300 characters'],
      default: '',
    },
    location: {
      type: {
        type: String,
        enum: ['Point'],
        default: 'Point',
      },
      coordinates: {
        type: [Number], // [longitude, latitude]
        default: [0, 0],
      },
      city: {
        type: String,
        default: '',
      },
      neighborhood: {
        type: String,
        default: '',
      },
    },
    role: {
      type: String,
      enum: ['user', 'admin', 'moderator'],
      default: 'user',
    },
    isVerified: {
      type: Boolean,
      default: false,
    },
    isSuspended: {
      type: Boolean,
      default: false,
      index: true,
    },
    suspendedAt: {
      type: Date,
      default: null,
    },
    suspendedReason: {
      type: String,
      trim: true,
      maxlength: [300, 'Suspension reason cannot exceed 300 characters'],
      default: '',
    },
    suspendedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    lastSeenAt: {
      type: Date,
      default: null,
    },
    // Refresh token sessions. `token` holds the SHA-256 hash of the refresh JWT
    // (legacy entries may still hold the plaintext JWT until their first refresh).
    // No TTL index here: a TTL on an array subfield deletes the WHOLE user document.
    refreshTokens: [
      {
        token: { type: String, required: true },
        family: { type: String, default: '' },
        createdAt: { type: Date, default: Date.now },
        expiresAt: { type: Date, default: null },
        rotatedAt: { type: Date, default: null },
      },
    ],
    // Bumped on password reset/change to invalidate every outstanding access & refresh token
    tokenVersion: {
      type: Number,
      default: 0,
    },
    // Security & lockout fields
    failedLoginAttempts: {
      type: Number,
      default: 0,
    },
    lockUntil: {
      type: Date,
      default: null,
    },
    // Blocked users
    blockedUsers: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    // Saved / Favorite listings
    favorites: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Listing',
      },
    ],
    // Reputation & Feedback Score
    feedbackScore: {
      positive: { type: Number, default: 0 },
      neutral: { type: Number, default: 0 },
      negative: { type: Number, default: 0 },
      totalReviews: { type: Number, default: 0 },
      positivePercentage: { type: Number, default: 0 },
    },
    // Detailed Seller Ratings (DSR - 0.0 to 5.0)
    detailedRatings: {
      itemAccuracy: { type: Number, default: 0 },
      communication: { type: Number, default: 0 },
      punctuality: { type: Number, default: 0 },
    },
    verifiedPhone: {
      type: Boolean,
      default: false,
    },
    verifiedEmail: {
      type: Boolean,
      default: true,
    },
    // W3C Web Push (VAPID) subscriptions for closed-app PWA notifications
    pushSubscriptions: [
      {
        endpoint: { type: String, required: true },
        keys: {
          p256dh: { type: String, required: true },
          auth: { type: String, required: true },
        },
        userAgent: { type: String, default: '' },
        createdAt: { type: Date, default: Date.now },
      },
    ],
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

userSchema.index({ 'location.coordinates': '2dsphere' });
userSchema.index({ favorites: 1 });

// Hash password before saving (skip only if already a full 60-character bcrypt hash)
userSchema.pre('save', async function () {
  if (!this.isModified('password')) return;
  if (typeof this.password === 'string' && /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(this.password)) {
    return;
  }
  const salt = await bcrypt.genSalt(12);
  this.password = await bcrypt.hash(this.password, salt);
});

// Compare password method
userSchema.methods.comparePassword = async function (candidatePassword) {
  return await bcrypt.compare(candidatePassword, this.password);
};

// Check if account is locked
userSchema.methods.isLocked = function () {
  return !!(this.lockUntil && this.lockUntil > Date.now());
};

// Increment login attempts & lock if needed (progressive lockout: 5 failures = 15m lock)
userSchema.methods.handleFailedLogin = async function () {
  const maxAttempts = 5;
  const lockTime = 15 * 60 * 1000; // 15 minutes

  this.failedLoginAttempts += 1;
  if (this.failedLoginAttempts >= maxAttempts) {
    this.lockUntil = new Date(Date.now() + lockTime);
  }
  return await this.save();
};

userSchema.methods.resetFailedLogin = async function () {
  if (this.failedLoginAttempts > 0 || this.lockUntil) {
    this.failedLoginAttempts = 0;
    this.lockUntil = null;
    return await this.save();
  }
};

const User = mongoose.model('User', userSchema);
export default User;
