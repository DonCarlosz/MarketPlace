import AuthThrottle from '../models/AuthThrottle.js';

export const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
export const OTP_DAILY_SEND_CAP = 10;
export const OTP_ATTEMPT_WINDOW_MS = 60 * 60 * 1000;
export const OTP_ATTEMPT_BUDGET = 10; // wrong codes per email per hour, across resends
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_BASE_LOCK_MS = 60 * 1000;
export const LOGIN_MAX_LOCK_MS = 30 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const STATE_TTL_MS = 25 * 60 * 60 * 1000;

const ts = (d) => (d ? new Date(d).getTime() : 0);
const secs = (ms) => Math.max(1, Math.ceil(ms / 1000));

// ---------- Pure state helpers (unit tested) ----------

export const evaluateOtpSend = (state, now = Date.now()) => {
  const s = state || {};
  if (s.lastSentAt && now - ts(s.lastSentAt) < OTP_RESEND_COOLDOWN_MS) {
    return { allowed: false, reason: 'cooldown', retryAfter: secs(OTP_RESEND_COOLDOWN_MS - (now - ts(s.lastSentAt))) };
  }
  const inWindow = s.sendWindowStart && now - ts(s.sendWindowStart) < DAY_MS;
  if (inWindow && (s.sendCount || 0) >= OTP_DAILY_SEND_CAP) {
    return { allowed: false, reason: 'daily_cap', retryAfter: secs(DAY_MS - (now - ts(s.sendWindowStart))) };
  }
  return { allowed: true, retryAfter: 0 };
};

export const applyOtpSend = (state, now = Date.now()) => {
  const s = { ...(state || {}) };
  const inWindow = s.sendWindowStart && now - ts(s.sendWindowStart) < DAY_MS;
  s.sendWindowStart = inWindow ? s.sendWindowStart : new Date(now);
  s.sendCount = (inWindow ? s.sendCount || 0 : 0) + 1;
  s.lastSentAt = new Date(now);
  return s;
};

export const evaluateOtpAttempt = (state, now = Date.now()) => {
  const s = state || {};
  const inWindow = s.windowStart && now - ts(s.windowStart) < OTP_ATTEMPT_WINDOW_MS;
  if (inWindow && (s.count || 0) >= OTP_ATTEMPT_BUDGET) {
    return { allowed: false, retryAfter: secs(OTP_ATTEMPT_WINDOW_MS - (now - ts(s.windowStart))) };
  }
  return { allowed: true, remaining: OTP_ATTEMPT_BUDGET - (inWindow ? s.count || 0 : 0) };
};

export const applyOtpFailure = (state, now = Date.now()) => {
  const s = { ...(state || {}) };
  const inWindow = s.windowStart && now - ts(s.windowStart) < OTP_ATTEMPT_WINDOW_MS;
  s.windowStart = inWindow ? s.windowStart : new Date(now);
  s.count = (inWindow ? s.count || 0 : 0) + 1;
  return s;
};

export const evaluateLogin = (state, now = Date.now()) => {
  const s = state || {};
  if (s.lockUntil && ts(s.lockUntil) > now) {
    return { allowed: false, retryAfter: secs(ts(s.lockUntil) - now) };
  }
  return { allowed: true };
};

// Progressive backoff scoped to email + IP: 5 failures in 15 min locks that pair for
// 1, 2, 4 ... up to 30 minutes. A stranger can never lock the real owner out globally.
export const applyLoginFailure = (state, now = Date.now()) => {
  const s = { ...(state || {}) };
  const inWindow = s.windowStart && now - ts(s.windowStart) < LOGIN_WINDOW_MS;
  s.windowStart = inWindow ? s.windowStart : new Date(now);
  s.count = (inWindow ? s.count || 0 : 0) + 1;
  if (s.count >= LOGIN_MAX_FAILURES) {
    const streak = (s.lockStreak || 0) + 1;
    s.lockStreak = streak;
    s.lockUntil = new Date(now + Math.min(LOGIN_BASE_LOCK_MS * 2 ** (streak - 1), LOGIN_MAX_LOCK_MS));
    s.count = 0;
    s.windowStart = new Date(now);
  }
  return s;
};

// ---------- Persistence ----------

const STATE_FIELDS = ['count', 'windowStart', 'lockUntil', 'lockStreak', 'lastSentAt', 'sendCount', 'sendWindowStart'];

export const loadThrottle = async (key) => {
  try {
    return (await AuthThrottle.findOne({ key }).lean()) || {};
  } catch {
    return {};
  }
};

export const saveThrottle = async (key, state, now = Date.now()) => {
  const $set = { expireAt: new Date(now + STATE_TTL_MS) };
  for (const f of STATE_FIELDS) if (state[f] !== undefined) $set[f] = state[f];
  try {
    await AuthThrottle.updateOne({ key }, { $set }, { upsert: true });
  } catch (err) {
    console.warn('[AuthThrottle] save failed:', err?.message || err);
  }
};

export const clearThrottle = async (key) => {
  try {
    await AuthThrottle.deleteOne({ key });
  } catch {
    /* ignore */
  }
};

export const otpSendKey = (purpose, email) => `otp-send:${purpose}:${email}`;
export const otpAttemptKey = (purpose, email) => `otp-verify:${purpose}:${email}`;
export const loginKey = (email, ip) => `login:${email}:${ip || 'unknown'}`;
