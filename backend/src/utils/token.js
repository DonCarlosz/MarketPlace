import crypto from 'crypto';
import jwt from 'jsonwebtoken';

const getJwtSecret = () => {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('FATAL: JWT_SECRET environment variable must be set in production.');
  }
  return 'obuy_local_dev_jwt_secret_key_2026';
};

const getJwtRefreshSecret = () => {
  if (process.env.JWT_REFRESH_SECRET) return process.env.JWT_REFRESH_SECRET;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('FATAL: JWT_REFRESH_SECRET environment variable must be set in production.');
  }
  return 'obuy_local_dev_refresh_secret_key_2026';
};

export const assertAuthSecretsConfigured = () => {
  getJwtSecret();
  getJwtRefreshSecret();
  if (process.env.NODE_ENV !== 'production' && (!process.env.JWT_SECRET || !process.env.JWT_REFRESH_SECRET)) {
    console.warn('[Auth] Using local dev JWT fallback secrets. Set JWT_SECRET and JWT_REFRESH_SECRET in .env.');
  }
};

export const verifyAccessToken = (token) => {
  return jwt.verify(token, getJwtSecret());
};

export const generateAccessToken = (userId, tokenVersion = 0) => {
  return jwt.sign({ id: userId, tv: Number(tokenVersion) || 0 }, getJwtSecret(), {
    expiresIn: process.env.JWT_EXPIRES_IN || '1h',
  });
};

// Sliding refresh window: every rotation issues a fresh token valid for another 30 days.
// A random jti guarantees two tokens minted in the same second never collide.
export const generateRefreshToken = (userId, tokenVersion = 0) => {
  return jwt.sign(
    { id: userId, tv: Number(tokenVersion) || 0, jti: crypto.randomBytes(16).toString('hex') },
    getJwtRefreshSecret(),
    { expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '30d' }
  );
};

export const hashToken = (token) =>
  crypto.createHash('sha256').update(String(token || '')).digest('hex');

// True when a decoded token carries a tokenVersion that no longer matches the user.
// Tokens minted before tokenVersion existed (no tv claim) stay valid until they expire.
export const isTokenVersionStale = (decoded, user) =>
  typeof decoded?.tv === 'number' && decoded.tv !== (Number(user?.tokenVersion) || 0);

export const verifyRefreshToken = (token) => {
  return jwt.verify(token, getJwtRefreshSecret());
};
