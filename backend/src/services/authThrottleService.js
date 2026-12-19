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

// Atomic claim before sending an OTP email so concurrent requests cannot race past cooldown/daily cap.
export const claimOtpSend = async (key, now = Date.now()) => {
  const nowDate = new Date(now);
  const cooldownCutoff = new Date(now - OTP_RESEND_COOLDOWN_MS);
  const dayCutoff = new Date(now - DAY_MS);
  const expireAt = new Date(now + STATE_TTL_MS);

  try {
    const claimed = await AuthThrottle.findOneAndUpdate(
      {
        key,
        $and: [
          { $or: [{ lastSentAt: null }, { lastSentAt: { $exists: false } }, { lastSentAt: { $lte: cooldownCutoff } }] },
          {
            $or: [
              { sendWindowStart: null },
              { sendWindowStart: { $exists: false } },
              { sendWindowStart: { $lte: dayCutoff } },
              { sendCount: { $lt: OTP_DAILY_SEND_CAP } },
            ],
          },
        ],
      },
      [
        {
          $set: {
            key,
            expireAt,
            _inWindow: {
              $and: [
                { $ne: ['$sendWindowStart', null] },
                { $gt: ['$sendWindowStart', dayCutoff] },
              ],
            },
          },
        },
        {
          $set: {
            sendWindowStart: { $cond: ['$_inWindow', '$sendWindowStart', nowDate] },
            sendCount: { $add: [{ $cond: ['$_inWindow', { $ifNull: ['$sendCount', 0] }, 0] }, 1] },
            lastSentAt: nowDate,
          },
        },
        { $unset: '_inWindow' },
      ],
      { upsert: true, new: true }
    ).lean();
    if (claimed) return { allowed: true, retryAfter: 0, claimedAt: nowDate };
  } catch (err) {
    // E11000 occurs when the document exists but failed the filter (cooldown / daily cap active)
    if (err?.code !== 11000) {
      console.warn('[AuthThrottle] atomic claimOtpSend fallback:', err?.message || err);
    }
  }

  const current = await loadThrottle(key);
  const verdict = evaluateOtpSend(current, now);
  return { ...verdict, claimedAt: null };
};

// Roll back an OTP send claim if the upstream email API fails before delivering the code.
export const rollbackOtpSend = async (key, claimedAt) => {
  if (!claimedAt) return;
  try {
    await AuthThrottle.updateOne(
      { key, lastSentAt: claimedAt },
      { $set: { lastSentAt: null }, $inc: { sendCount: -1 } }
    );
  } catch {
    /* ignore */
  }
};

// Atomic failed-OTP attempt counter (eliminates concurrent brute-force lost updates).
export const recordOtpAttemptFailure = async (key, now = Date.now()) => {
  const nowDate = new Date(now);
  const windowCutoff = new Date(now - OTP_ATTEMPT_WINDOW_MS);
  const expireAt = new Date(now + STATE_TTL_MS);
  try {
    await AuthThrottle.findOneAndUpdate(
      { key },
      [
        {
          $set: {
            key,
            expireAt,
            _inWindow: {
              $and: [{ $ne: ['$windowStart', null] }, { $gt: ['$windowStart', windowCutoff] }],
            },
          },
        },
        {
          $set: {
            windowStart: { $cond: ['$_inWindow', '$windowStart', nowDate] },
            count: { $add: [{ $cond: ['$_inWindow', { $ifNull: ['$count', 0] }, 0] }, 1] },
          },
        },
        { $unset: '_inWindow' },
      ],
      { upsert: true }
    );
  } catch (err) {
    console.warn('[AuthThrottle] atomic recordOtpAttemptFailure failed:', err?.message || err);
  }
};

// Atomic failed-login counter + progressive lock computation.
export const recordLoginFailure = async (key, now = Date.now()) => {
  const nowDate = new Date(now);
  const windowCutoff = new Date(now - LOGIN_WINDOW_MS);
  const expireAt = new Date(now + STATE_TTL_MS);
  try {
    const updated = await AuthThrottle.findOneAndUpdate(
      { key },
      [
        {
          $set: {
            key,
            expireAt,
            _inWindow: {
              $and: [{ $ne: ['$windowStart', null] }, { $gt: ['$windowStart', windowCutoff] }],
            },
          },
        },
        {
          $set: {
            windowStart: { $cond: ['$_inWindow', '$windowStart', nowDate] },
            count: { $add: [{ $cond: ['$_inWindow', { $ifNull: ['$count', 0] }, 0] }, 1] },
          },
        },
        { $unset: '_inWindow' },
      ],
      { upsert: true, new: true }
    ).lean();

    if (updated && (updated.count || 0) >= LOGIN_MAX_FAILURES) {
      const nextStreak = (updated.lockStreak || 0) + 1;
      const lockMs = Math.min(LOGIN_BASE_LOCK_MS * 2 ** (nextStreak - 1), LOGIN_MAX_LOCK_MS);
      await AuthThrottle.updateOne(
        { key, count: { $gte: LOGIN_MAX_FAILURES } },
        {
          $set: {
            lockStreak: nextStreak,
            lockUntil: new Date(now + lockMs),
            count: 0,
            windowStart: nowDate,
            expireAt,
          },
        }
      );
    }
  } catch (err) {
    console.warn('[AuthThrottle] atomic recordLoginFailure failed:', err?.message || err);
  }
};

export const otpSendKey = (purpose, email) => `otp-send:${purpose}:${email}`;
export const otpAttemptKey = (purpose, email) => `otp-verify:${purpose}:${email}`;
export const loginKey = (email, ip) => `login:${email}:${ip || 'unknown'}`;
