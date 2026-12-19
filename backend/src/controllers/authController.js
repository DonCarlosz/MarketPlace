import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import validator from 'validator';
import User from '../models/User.js';
import Otp from '../models/Otp.js';
import { issueSession, rotateRefreshToken, revokeRefreshToken, RefreshError } from '../services/refreshTokenService.js';
import { verifyRefreshToken } from '../utils/token.js';
import {
  evaluateOtpAttempt,
  evaluateLogin,
  loadThrottle,
  clearThrottle,
  claimOtpSend,
  rollbackOtpSend,
  recordOtpAttemptFailure,
  recordLoginFailure,
  otpSendKey,
  otpAttemptKey,
  loginKey,
  OTP_RESEND_COOLDOWN_MS,
} from '../services/authThrottleService.js';
import { sendOtpEmail } from '../utils/email.js';
import { isSafeImageUrl } from '../utils/sanitize.js';
import { deleteMediaAsset } from '../services/mediaStorageService.js';

const MAX_OTP_ATTEMPTS = 5;

const RESEND_COOLDOWN_SECONDS = Math.round(OTP_RESEND_COOLDOWN_MS / 1000);

const isValidLngLat = (coordinates) =>
  Array.isArray(coordinates) &&
  coordinates.length === 2 &&
  coordinates.every((c) => typeof c === 'number' && Number.isFinite(c)) &&
  Math.abs(coordinates[0]) <= 180 &&
  Math.abs(coordinates[1]) <= 90;

// Atomically claims an OTP send slot before calling Brevo; responds 429 and returns null when throttled.
const guardAndClaimOtpSend = async (purpose, email, res) => {
  const verdict = await claimOtpSend(otpSendKey(purpose, email));
  if (!verdict.allowed) {
    res.set('Retry-After', String(verdict.retryAfter));
    res.status(429).json({
      success: false,
      retryAfter: verdict.retryAfter,
      message:
        verdict.reason === 'cooldown'
          ? `Please wait ${verdict.retryAfter} seconds before requesting another code.`
          : 'Daily verification code limit reached for this email. Please try again later.',
    });
    return null;
  }
  return verdict;
};

// Per-email wrong-code budget that survives resends (a fresh code does not reset it)
const guardOtpAttempt = async (purpose, email, res) => {
  const state = await loadThrottle(otpAttemptKey(purpose, email));
  const verdict = evaluateOtpAttempt(state);
  if (!verdict.allowed) {
    res.set('Retry-After', String(verdict.retryAfter));
    res.status(429).json({
      success: false,
      retryAfter: verdict.retryAfter,
      message: `Too many incorrect codes for this email. Try again in ${Math.ceil(verdict.retryAfter / 60)} minutes.`,
    });
    return null;
  }
  return state;
};

const sessionUserPayload = (user) => ({
  _id: user._id.toString(),
  id: user._id.toString(),
  name: user.name,
  email: user.email,
  location: user.location,
  avatar: user.avatar,
  coverImage: user.coverImage || '',
  role: user.role,
  isVerified: user.isVerified,
  favorites: user.favorites || [],
});

const generateSecureOtp = () => crypto.randomInt(100000, 1000000).toString();

const safeOtpCompare = (storedOtp, submittedOtp) => {
  if (typeof storedOtp !== 'string' || typeof submittedOtp !== 'string') return false;
  const bufA = Buffer.from(storedOtp);
  const bufB = Buffer.from(submittedOtp);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

// @desc    Send 6-digit OTP for signup verification
// @route   POST /api/auth/send-signup-otp
export const sendSignupOtp = async (req, res, next) => {
  try {
    const { name, email, password, city, neighborhood, coordinates } = req.body;

    if (
      typeof name !== 'string' ||
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      !name.trim() ||
      !email.trim() ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message: 'Name, email, and password are required',
      });
    }

    const cleanEmail = email.toLowerCase().trim();
    if (!validator.isEmail(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address',
      });
    }

    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({
        success: false,
        message: 'Password must be between 8 and 128 characters long',
      });
    }

    const existingUser = await User.findOne({ email: cleanEmail });
    if (existingUser && existingUser.isVerified) {
      return res.status(400).json({
        success: false,
        message: 'An account with this email is already registered. Please log in or use Forgot Password.',
      });
    }

    const claim = await guardAndClaimOtpSend('signup', cleanEmail, res);
    if (!claim) return;

    // Generate cryptographically secure 6-digit numeric OTP
    const otp = generateSecureOtp();

    // Hash password BEFORE storing in temporary OTP collection (never persist plaintext passwords)
    const salt = await bcrypt.genSalt(12);
    const hashedPassword = await bcrypt.hash(password, salt);

    await Otp.deleteMany({ email: cleanEmail, purpose: 'signup' });

    await Otp.create({
      email: cleanEmail,
      otp,
      purpose: 'signup',
      attempts: 0,
      pendingUserData: {
        name: name.trim().slice(0, 60),
        email: cleanEmail,
        password: hashedPassword,
        location: {
          type: 'Point',
          city: typeof city === 'string' && city.trim() ? city.trim().slice(0, 80) : 'Local Area',
          neighborhood: typeof neighborhood === 'string' ? neighborhood.trim().slice(0, 80) : '',
          coordinates: isValidLngLat(coordinates) ? coordinates : [0, 0],
        },
      },
    });

    try {
      await sendOtpEmail({
        toEmail: cleanEmail,
        toName: name.trim().slice(0, 60),
        otp,
        purpose: 'signup',
      });
    } catch (mailErr) {
      await rollbackOtpSend(otpSendKey('signup', cleanEmail), claim.claimedAt);
      throw mailErr;
    }

    res.json({
      success: true,
      retryAfter: RESEND_COOLDOWN_SECONDS,
      message: `A 6-digit verification code has been sent to ${cleanEmail}. Please enter it to complete registration.`,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Verify signup OTP & create account
// @route   POST /api/auth/verify-signup-otp
export const verifySignupOtp = async (req, res, next) => {
  try {
    const { email, otp } = req.body;

    if (typeof email !== 'string' || !email.trim() || !otp) {
      return res.status(400).json({
        success: false,
        message: 'Email and 6-digit verification code are required',
      });
    }

    const cleanEmail = email.toLowerCase().trim();
    const cleanOtp = otp.toString().trim();

    const attemptState = await guardOtpAttempt('signup', cleanEmail, res);
    if (!attemptState) return;

    const otpRecord = await Otp.findOne({ email: cleanEmail, purpose: 'signup' }).sort({
      createdAt: -1,
    });

    if (!otpRecord) {
      return res.status(400).json({
        success: false,
        message: 'Verification code has expired or was not requested. Please request a new code.',
      });
    }

    if ((otpRecord.attempts || 0) >= MAX_OTP_ATTEMPTS) {
      await Otp.deleteMany({ email: cleanEmail, purpose: 'signup' });
      return res.status(429).json({
        success: false,
        message: 'Too many failed verification attempts. Please request a fresh code.',
      });
    }

    if (!safeOtpCompare(otpRecord.otp, cleanOtp)) {
      const [updatedOtp] = await Promise.all([
        Otp.findByIdAndUpdate(otpRecord._id, { $inc: { attempts: 1 } }, { new: true }).lean(),
        recordOtpAttemptFailure(otpAttemptKey(otpRecord.purpose, cleanEmail)),
      ]);
      const attemptsNow = updatedOtp?.attempts ?? (otpRecord.attempts || 0) + 1;
      if (attemptsNow >= MAX_OTP_ATTEMPTS) {
        await Otp.deleteMany({ email: cleanEmail, purpose: 'signup' });
      }
      const remaining = Math.max(0, MAX_OTP_ATTEMPTS - attemptsNow);
      return res.status(400).json({
        success: false,
        message:
          remaining > 0
            ? `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
            : 'Too many incorrect attempts. Please request a new verification code.',
      });
    }

    // Atomically consume the OTP so concurrent verifications cannot run twice
    const consumed = await Otp.findOneAndDelete({ _id: otpRecord._id, attempts: { $lt: MAX_OTP_ATTEMPTS } });
    if (!consumed) {
      return res.status(400).json({
        success: false,
        message: 'Verification code has expired or was already used. Please request a new code.',
      });
    }

    const pendingData = consumed.pendingUserData;
    if (!pendingData) {
      return res.status(400).json({
        success: false,
        message: 'Registration session expired. Please start registration again.',
      });
    }

    const safePendingLocation = {
      type: 'Point',
      city: pendingData.location?.city || 'Local Area',
      neighborhood: pendingData.location?.neighborhood || '',
      coordinates: isValidLngLat(pendingData.location?.coordinates) ? pendingData.location.coordinates : [0, 0],
    };

    let user = await User.findOne({ email: cleanEmail });
    if (user && user.isVerified) {
      await Otp.deleteMany({ email: cleanEmail });
      return res.status(400).json({
        success: false,
        message: 'An account with this email is already registered. Please log in.',
      });
    }

    if (user && !user.isVerified) {
      user.name = pendingData.name;
      user.password = pendingData.password;
      user.location = safePendingLocation;
      user.isVerified = true;
      user.verifiedEmail = true;
      // Invalidate any stale sessions that belonged to an old unverified account
      user.refreshTokens = [];
      user.tokenVersion = (Number(user.tokenVersion) || 0) + 1;
      await user.save();
    } else {
      user = await User.create({
        ...pendingData,
        location: safePendingLocation,
        isVerified: true,
        verifiedEmail: true,
      });
    }

    await Otp.deleteMany({ email: cleanEmail, purpose: 'signup' });
    await clearThrottle(otpAttemptKey('signup', cleanEmail));

    const { accessToken, refreshToken } = await issueSession(user);

    res.status(201).json({
      success: true,
      message: 'Email verified and account created successfully!',
      accessToken,
      refreshToken,
      user: sessionUserPayload(user),
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Send OTP for forgotten password
// @route   POST /api/auth/forgot-password-otp
export const sendForgotPasswordOtp = async (req, res, next) => {
  try {
    const { email } = req.body;

    if (typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Please enter your registered email',
      });
    }

    const cleanEmail = email.toLowerCase().trim();
    if (!validator.isEmail(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address',
      });
    }

    // Cooldown applies whether or not the account exists so responses never reveal it
    const claim = await guardAndClaimOtpSend('forgot_password', cleanEmail, res);
    if (!claim) return;

    const user = await User.findOne({ email: cleanEmail });

    // Prevent account enumeration: respond consistently even if account does not exist
    if (!user) {
      return res.json({
        success: true,
        retryAfter: RESEND_COOLDOWN_SECONDS,
        message: `If an account exists for ${cleanEmail}, a 6-digit password reset code has been sent.`,
      });
    }

    const otp = generateSecureOtp();

    await Otp.deleteMany({ email: cleanEmail, purpose: 'forgot_password' });

    await Otp.create({
      email: cleanEmail,
      otp,
      purpose: 'forgot_password',
      attempts: 0,
    });

    try {
      await sendOtpEmail({
        toEmail: cleanEmail,
        toName: user.name,
        otp,
        purpose: 'forgot_password',
      });
    } catch (mailErr) {
      await rollbackOtpSend(otpSendKey('forgot_password', cleanEmail), claim.claimedAt);
      throw mailErr;
    }

    res.json({
      success: true,
      retryAfter: RESEND_COOLDOWN_SECONDS,
      message: `If an account exists for ${cleanEmail}, a 6-digit password reset code has been sent.`,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Reset password with OTP
// @route   POST /api/auth/reset-password-otp
export const resetPasswordWithOtp = async (req, res, next) => {
  try {
    const { email, otp, newPassword } = req.body;

    if (typeof email !== 'string' || !email.trim() || !otp || typeof newPassword !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Email, verification code, and new password are required',
      });
    }

    if (newPassword.length < 8 || newPassword.length > 128) {
      return res.status(400).json({
        success: false,
        message: 'New password must be between 8 and 128 characters long',
      });
    }

    const cleanEmail = email.toLowerCase().trim();
    const cleanOtp = otp.toString().trim();

    const attemptState = await guardOtpAttempt('forgot_password', cleanEmail, res);
    if (!attemptState) return;

    const otpRecord = await Otp.findOne({
      email: cleanEmail,
      purpose: 'forgot_password',
    }).sort({ createdAt: -1 });

    if (!otpRecord) {
      return res.status(400).json({
        success: false,
        message: 'Password reset code has expired. Please request a new code.',
      });
    }

    if ((otpRecord.attempts || 0) >= MAX_OTP_ATTEMPTS) {
      await Otp.deleteMany({ email: cleanEmail, purpose: 'forgot_password' });
      return res.status(429).json({
        success: false,
        message: 'Too many failed verification attempts. Please request a fresh reset code.',
      });
    }

    if (!safeOtpCompare(otpRecord.otp, cleanOtp)) {
      const [updatedOtp] = await Promise.all([
        Otp.findByIdAndUpdate(otpRecord._id, { $inc: { attempts: 1 } }, { new: true }).lean(),
        recordOtpAttemptFailure(otpAttemptKey(otpRecord.purpose, cleanEmail)),
      ]);
      const attemptsNow = updatedOtp?.attempts ?? (otpRecord.attempts || 0) + 1;
      if (attemptsNow >= MAX_OTP_ATTEMPTS) {
        await Otp.deleteMany({ email: cleanEmail, purpose: 'forgot_password' });
      }
      const remaining = Math.max(0, MAX_OTP_ATTEMPTS - attemptsNow);
      return res.status(400).json({
        success: false,
        message:
          remaining > 0
            ? `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
            : 'Too many incorrect attempts. Please request a fresh reset code.',
      });
    }

    // Atomically consume the reset OTP
    const consumed = await Otp.findOneAndDelete({ _id: otpRecord._id, attempts: { $lt: MAX_OTP_ATTEMPTS } });
    if (!consumed) {
      return res.status(400).json({
        success: false,
        message: 'Password reset code has expired. Please request a new code.',
      });
    }

    const user = await User.findOne({ email: cleanEmail }).select('+password');
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User account not found',
      });
    }

    // Hash explicitly before saving so no password pattern can ever bypass hashing
    const salt = await bcrypt.genSalt(12);
    user.password = await bcrypt.hash(newPassword, salt);
    user.failedLoginAttempts = 0;
    user.lockUntil = null;
    user.refreshTokens = [];
    user.tokenVersion = (Number(user.tokenVersion) || 0) + 1;
    await user.save();

    // Immediately terminate active Socket.IO sessions for this user across all devices
    const io = req.app.get('io');
    if (io) {
      io.in(`user_${user._id.toString()}`).disconnectSockets(true);
    }

    await Otp.deleteMany({ email: cleanEmail, purpose: 'forgot_password' });
    await clearThrottle(otpAttemptKey('forgot_password', cleanEmail));

    res.json({
      success: true,
      message: 'Password has been reset successfully! You can now log in with your new password.',
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Resend OTP
// @route   POST /api/auth/resend-otp
export const resendOtp = async (req, res, next) => {
  try {
    const { email, purpose = 'signup' } = req.body;

    if (typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Email is required to resend code',
      });
    }

    const validPurpose = purpose === 'forgot_password' ? 'forgot_password' : 'signup';
    const cleanEmail = email.toLowerCase().trim();

    const claim = await guardAndClaimOtpSend(validPurpose, cleanEmail, res);
    if (!claim) return;

    const existingOtp = await Otp.findOne({ email: cleanEmail, purpose: validPurpose }).sort({
      createdAt: -1,
    });

    if (!existingOtp) {
      // Preserve anti-enumeration on forgot_password by returning the same generic 200 response
      if (validPurpose === 'forgot_password') {
        return res.json({
          success: true,
          retryAfter: RESEND_COOLDOWN_SECONDS,
          message: `If an account exists for ${cleanEmail}, a 6-digit password reset code has been sent.`,
        });
      }
      await rollbackOtpSend(otpSendKey(validPurpose, cleanEmail), claim.claimedAt);
      return res.status(400).json({
        success: false,
        message: 'No pending verification found. Please start over.',
      });
    }

    const newOtp = generateSecureOtp();
    existingOtp.otp = newOtp;
    existingOtp.attempts = 0;
    existingOtp.createdAt = new Date(); // Reset 10m TTL
    await existingOtp.save();

    const userName = existingOtp.pendingUserData?.name || 'Member';

    try {
      await sendOtpEmail({
        toEmail: cleanEmail,
        toName: userName,
        otp: newOtp,
        purpose: validPurpose,
      });
    } catch (mailErr) {
      await rollbackOtpSend(otpSendKey(validPurpose, cleanEmail), claim.claimedAt);
      throw mailErr;
    }

    res.json({
      success: true,
      retryAfter: RESEND_COOLDOWN_SECONDS,
      message:
        validPurpose === 'forgot_password'
          ? `If an account exists for ${cleanEmail}, a 6-digit password reset code has been sent.`
          : `A new 6-digit verification code has been sent to ${cleanEmail}.`,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Legacy direct registration disabled to enforce OTP email verification
// @route   POST /api/auth/register
export const register = async (req, res) => {
  return res.status(403).json({
    success: false,
    message: 'Email verification is required to create an oBuy account. Please register using the 6-digit email verification code.',
  });
};

// @desc    Login user with rate-limiting and progressive lockout check
// @route   POST /api/auth/login
export const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide both email and password',
      });
    }

    const cleanEmail = email.toLowerCase().trim();

    // Failed-login backoff is scoped to email + IP so an attacker elsewhere can never lock
    // the real owner out of their account (no global account lockout).
    const throttleKey = loginKey(cleanEmail, req.ip);
    const throttleState = await loadThrottle(throttleKey);
    const gate = evaluateLogin(throttleState);
    if (!gate.allowed) {
      res.set('Retry-After', String(gate.retryAfter));
      return res.status(429).json({
        success: false,
        retryAfter: gate.retryAfter,
        message: `Too many failed attempts. Try again in ${Math.ceil(gate.retryAfter / 60)} minute${gate.retryAfter > 60 ? 's' : ''}.`,
      });
    }

    const user = await User.findOne({ email: cleanEmail }).select('+password');
    const isMatch = user ? await user.comparePassword(password) : false;

    if (!user || !isMatch) {
      await recordLoginFailure(throttleKey);
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password',
      });
    }

    if (user.isSuspended) {
      return res.status(403).json({
        success: false,
        suspended: true,
        message: user.suspendedReason
          ? `Your account has been suspended: ${user.suspendedReason}`
          : 'Your account has been suspended. Please contact oBuy support.',
      });
    }

    await clearThrottle(throttleKey);
    // Clear any legacy account-wide lock fields from the old lockout scheme
    await user.resetFailedLogin();

    const { accessToken, refreshToken } = await issueSession(user);

    res.json({
      success: true,
      message: 'Logged in successfully',
      accessToken,
      refreshToken,
      user: sessionUserPayload(user),
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Refresh access token
// @route   POST /api/auth/refresh
export const refreshToken = async (req, res, next) => {
  try {
    const { token } = req.body || {};

    if (typeof token !== 'string' || !token) {
      return res.status(401).json({
        success: false,
        message: 'Refresh token is required',
      });
    }

    // Always rotates the refresh token (sliding 30-day window) and enforces reuse revocation.
    const session = await rotateRefreshToken(token, Date.now());

    res.json({
      success: true,
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
    });
  } catch (error) {
    if (error instanceof RefreshError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    next(error);
  }
};

// @desc    Logout / revoke refresh token (works even when access token has already expired)
// @route   POST /api/auth/logout
export const logout = async (req, res, next) => {
  try {
    const { token } = req.body || {};

    if (typeof token === 'string' && token) {
      let targetUserId = req.user?._id || null;
      if (!targetUserId) {
        try {
          const decoded = verifyRefreshToken(token);
          if (decoded?.id) targetUserId = decoded.id;
        } catch {
          // Expired/invalid refresh token: nothing to revoke on server
        }
      }
      if (targetUserId) {
        await revokeRefreshToken(targetUserId, token);
      }
    }

    res.json({
      success: true,
      message: 'Logged out successfully',
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get current user profile
// @route   GET /api/auth/me
export const getMe = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).select('-refreshTokens');
    res.json({
      success: true,
      user,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update current user profile
// @route   PUT /api/auth/me
export const updateProfile = async (req, res, next) => {
  try {
    const { name, bio, phone, avatar, coverImage, city, neighborhood, coordinates } = req.body;

    const updateFields = {};
    if (typeof name === 'string' && name.trim()) {
      updateFields.name = name.trim().slice(0, 60);
    }
    if (typeof bio === 'string') {
      updateFields.bio = bio.trim().slice(0, 300);
    }
    if (typeof phone === 'string') {
      updateFields.phone = phone.trim().slice(0, 25);
    }
    if (avatar !== undefined) {
      if (!isSafeImageUrl(avatar)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid profile image URL.',
        });
      }
      updateFields.avatar = typeof avatar === 'string' ? avatar.trim() : '';
    }
    if (coverImage !== undefined) {
      if (!isSafeImageUrl(coverImage)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid cover image URL.',
        });
      }
      updateFields.coverImage = typeof coverImage === 'string' ? coverImage.trim() : '';
    }

    if (city !== undefined || neighborhood !== undefined || coordinates !== undefined) {
      const existingCoords = isValidLngLat(req.user.location?.coordinates)
        ? req.user.location.coordinates
        : [0, 0];
      updateFields.location = {
        type: 'Point',
        city: typeof city === 'string' && city.trim() ? city.trim().slice(0, 80) : req.user.location?.city || '',
        neighborhood:
          typeof neighborhood === 'string'
            ? neighborhood.trim().slice(0, 80)
            : req.user.location?.neighborhood || '',
        coordinates: isValidLngLat(coordinates) ? coordinates : existingCoords,
      };
    }

    const previousAvatar = req.user?.avatar || '';
    const previousCover = req.user?.coverImage || '';

    const updatedUser = await User.findByIdAndUpdate(
      req.user._id,
      { $set: updateFields },
      { new: true, runValidators: true }
    ).select('-refreshTokens');

    // Orphan cleanup: delete old avatar/cover from Cloudinary or MongoDB Media when replaced or cleared
    if (avatar !== undefined && previousAvatar && previousAvatar !== updateFields.avatar) {
      deleteMediaAsset(previousAvatar, { ownerId: req.user._id }).catch(() => {});
    }
    if (coverImage !== undefined && previousCover && previousCover !== updateFields.coverImage) {
      deleteMediaAsset(previousCover, { ownerId: req.user._id }).catch(() => {});
    }

    res.json({
      success: true,
      user: updatedUser,
    });
  } catch (error) {
    next(error);
  }
};
