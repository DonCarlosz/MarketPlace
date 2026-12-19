import rateLimit from 'express-rate-limit';
import { verifyAccessToken } from '../utils/token.js';

// Collapse IPv6 clients to their /64 prefix so rotating interface IDs cannot bypass rate limits.
const normalizeClientIp = (rawIp) => {
  const ip = String(rawIp || 'unknown').replace(/^::ffff:/i, '');
  if (ip.includes(':')) {
    const parts = ip.split(':').slice(0, 4).join(':');
    return `${parts}::/64`;
  }
  return ip;
};

// Key by authenticated user when possible so many people behind one carrier NAT / campus IP
// do not share a single bucket. Anonymous traffic falls back to the normalized client IP.
export const userOrIpKey = (req) => {
  if (req.user?._id) return `u:${req.user._id}`;
  const header = req.headers?.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    try {
      const decoded = verifyAccessToken(header.slice(7));
      if (decoded?.id) return `u:${decoded.id}`;
    } catch {
      /* expired or invalid: fall back to IP */
    }
  }
  return `ip:${normalizeClientIp(req.ip)}`;
};

// Global API rate limiter: 250 requests per 15 minutes
export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 250,
  keyGenerator: userOrIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many requests from this IP, please try again in 15 minutes.',
  },
});

// Strict auth limiter (login, register): 25 attempts per 15 minutes per IP
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many authentication attempts from this IP, please try again later.',
  },
});

// Token refresh limiter: generous and separate from login so multi-tab refreshes and
// reconnect storms never lock users out of the login form (and vice versa)
export const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many session refresh requests. Please wait a moment.',
  },
});

// Review submission limiter, keyed per user
export const reviewLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  keyGenerator: userOrIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many reviews submitted. Please try again later.',
  },
});

// Strict OTP limiter (send/verify/reset OTP): 10 attempts per 15 minutes
export const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many verification code attempts. Please wait 15 minutes before trying again.',
  },
});

// Strict guest AI limiter (unauthenticated users): 6 requests per hour per IP to protect Gemini quota
export const guestAiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 6,
  skip: (req) => Boolean(req.user?._id),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: 'GUEST_AI_LIMIT',
    message:
      'Guest AI preview limit reached (6 questions/hour). Sign in to your free oBuy account for full AI Assistant access.',
  },
});

// Authenticated AI endpoint limiter to protect Gemini quota: 30 requests per 15 minutes
export const aiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyGenerator: userOrIpKey,
  skip: (req) => !req.user?._id && req.path === '/chat',
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'oBuy AI rate limit reached. Please wait a few minutes before sending more queries.',
  },
});

// Upload limiter to prevent bandwidth/memory abuse: 80 uploads per 15 minutes
// Photos are now uploaded one per request (G19: per-photo progress and retry), so a 20-photo
// bulk post plus a few retries must fit in one window. Files are compressed in the browser first.
export const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 80,
  keyGenerator: userOrIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many file uploads. Please try again shortly.',
  },
});

// Listing creation limiter to curb spam
export const createListingLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 25,
  keyGenerator: userOrIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Hourly listing creation limit reached. Please wait before creating more listings.',
  },
});

// Generous crawler-friendly limiter for public OG previews, Sharp OG thumbnails, and sitemap.xml
export const seoLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  keyGenerator: (req) => `seo:${normalizeClientIp(req.ip)}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many preview requests. Please retry shortly.',
});

// Dedicated limiter for /api/notifications/test to prevent outbound Web Push abuse
export const pushTestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: userOrIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many test push requests. Please wait a few minutes.',
  },
});

// Admin control plane limiter (generous for interactive CMS work, bounded against abuse)
export const adminLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  keyGenerator: userOrIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Admin rate limit reached. Please wait a moment.',
  },
});

// Public logistics contact click counter limiter (prevents click-count inflation)
export const logisticsClickLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyGenerator: userOrIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many requests. Please try again shortly.',
  },
});

