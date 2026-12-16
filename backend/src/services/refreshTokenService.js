import crypto from 'crypto';
import User from '../models/User.js';
import {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
  hashToken,
  isTokenVersionStale,
} from '../utils/token.js';

export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000; // sliding 30-day window
export const ROTATION_GRACE_MS = 15 * 1000; // multi-tab refresh grace window
export const ROTATED_RETENTION_MS = 10 * 60 * 1000; // keep rotated entries briefly for reuse detection
export const MAX_ACTIVE_SESSIONS = 10;

const ts = (d) => (d ? new Date(d).getTime() : 0);

export const entryExpiry = (entry) =>
  entry?.expiresAt ? ts(entry.expiresAt) : ts(entry?.createdAt) + REFRESH_TTL_MS;

// Matches both hashed entries and legacy plaintext entries
export const findTokenEntry = (entries = [], token) => {
  if (!token) return null;
  const hash = hashToken(token);
  return entries.find((e) => e && (e.token === hash || e.token === token)) || null;
};

// 'unknown' | 'expired' | 'active' | 'grace' | 'reused'
export const classifyEntry = (entry, now = Date.now()) => {
  if (!entry) return 'unknown';
  if (entryExpiry(entry) <= now) return 'expired';
  if (!entry.rotatedAt) return 'active';
  return now - ts(entry.rotatedAt) <= ROTATION_GRACE_MS ? 'grace' : 'reused';
};

// Returns the entries worth keeping: unexpired, recently rotated, newest MAX_ACTIVE_SESSIONS active.
export const pruneEntries = (entries = [], now = Date.now()) => {
  const alive = entries.filter((e) => e && entryExpiry(e) > now);
  const rotated = alive.filter((e) => e.rotatedAt && now - ts(e.rotatedAt) <= ROTATED_RETENTION_MS);
  const active = alive
    .filter((e) => !e.rotatedAt)
    .sort((a, b) => ts(b.createdAt) - ts(a.createdAt))
    .slice(0, MAX_ACTIVE_SESSIONS);
  return [...active, ...rotated];
};

export const pruneUserTokens = async (userId, now = Date.now()) => {
  const doc = await User.findById(userId).select('refreshTokens').lean();
  if (!doc) return;
  const keep = new Set(pruneEntries(doc.refreshTokens || [], now).map((e) => String(e._id)));
  const removeIds = (doc.refreshTokens || []).filter((e) => !keep.has(String(e._id))).map((e) => e._id);
  if (removeIds.length > 0) {
    await User.updateOne({ _id: userId }, { $pull: { refreshTokens: { _id: { $in: removeIds } } } });
  }
};

// Mint a new access + refresh token pair and persist only the refresh token hash.
export const issueSession = async (user, { family } = {}) => {
  const tokenVersion = Number(user.tokenVersion) || 0;
  const accessToken = generateAccessToken(user._id, tokenVersion);
  const refreshToken = generateRefreshToken(user._id, tokenVersion);
  const now = Date.now();
  await User.updateOne(
    { _id: user._id },
    {
      $push: {
        refreshTokens: {
          token: hashToken(refreshToken),
          family: family || crypto.randomUUID(),
          createdAt: new Date(now),
          expiresAt: new Date(now + REFRESH_TTL_MS),
          rotatedAt: null,
        },
      },
    }
  );
  await pruneUserTokens(user._id, now);
  return { accessToken, refreshToken };
};

export class RefreshError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Rotate a refresh token. Accepts hashed and legacy plaintext entries (plaintext is migrated
 * to its hash on first use). A token rotated within ROTATION_GRACE_MS is still honoured so
 * several tabs refreshing together never trigger a false reuse revocation.
 */
export const rotateRefreshToken = async (token, now = Date.now(), { rotate = true } = {}) => {
  let decoded;
  try {
    decoded = verifyRefreshToken(token);
  } catch {
    throw new RefreshError(403, 'Invalid or expired refresh token. Please log in again.');
  }

  const user = await User.findById(decoded.id).select('refreshTokens tokenVersion');
  if (!user) throw new RefreshError(401, 'User no longer exists');
  if (isTokenVersionStale(decoded, user)) {
    throw new RefreshError(403, 'Session has been revoked. Please log in again.');
  }

  const entry = findTokenEntry(user.refreshTokens, token);
  let state = classifyEntry(entry, now);

  if (!rotate) {
    // Older app bundles (e.g. a stale PWA cache) do not store rotated tokens yet. Keep their
    // token valid and just mint an access token, migrating a plaintext entry to its hash.
    if (state !== 'active' && state !== 'grace') {
      throw new RefreshError(403, 'Refresh token has been revoked. Please log in again.');
    }
    if (entry.token !== hashToken(token)) {
      await User.updateOne(
        { _id: user._id, 'refreshTokens._id': entry._id },
        { $set: { 'refreshTokens.$.token': hashToken(token) } }
      );
    }
    return { accessToken: generateAccessToken(user._id, Number(user.tokenVersion) || 0), refreshToken: null };
  }

  if (state === 'active') {
    const claim = await User.updateOne(
      { _id: user._id, refreshTokens: { $elemMatch: { _id: entry._id, rotatedAt: null } } },
      { $set: { 'refreshTokens.$.rotatedAt': new Date(now), 'refreshTokens.$.token': hashToken(token) } }
    );
    if (!claim.modifiedCount) {
      // Another tab rotated it a moment ago: re-read and fall back to the grace rules
      const fresh = await User.findById(user._id).select('refreshTokens').lean();
      state = classifyEntry(findTokenEntry(fresh?.refreshTokens || [], token), now);
      if (state === 'active') state = 'grace';
    }
  }

  if (state === 'reused') {
    // A long-rotated token came back: treat its whole session family as compromised
    const pullFilter = entry.family ? { family: entry.family } : { _id: entry._id };
    await User.updateOne({ _id: user._id }, { $pull: { refreshTokens: pullFilter } });
    throw new RefreshError(403, 'Refresh token has been revoked. Please log in again.');
  }

  if (state !== 'active' && state !== 'grace') {
    throw new RefreshError(403, 'Refresh token has been revoked. Please log in again.');
  }

  return issueSession(user, { family: entry?.family || undefined });
};

export const revokeRefreshToken = async (userId, token) => {
  if (!token) return;
  await User.updateOne(
    { _id: userId },
    { $pull: { refreshTokens: { token: { $in: [hashToken(token), token] } } } }
  );
};
