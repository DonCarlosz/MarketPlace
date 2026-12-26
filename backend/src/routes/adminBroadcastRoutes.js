import express from 'express';
import rateLimit from 'express-rate-limit';
import { authorize } from '../middleware/auth.js';
import { userOrIpKey } from '../middleware/rateLimiter.js';
import { broadcastService, BroadcastError } from '../services/broadcastService.js';

const router = express.Router();
router.use(authorize('admin'));

const testLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: userOrIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many test broadcasts. Please wait a few minutes.' },
});

const handle = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof BroadcastError) {
      return res.status(err.status).json({ success: false, message: err.message, ...err.extra });
    }
    next(err);
  }
};

router.get('/', handle(async (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.set('Pragma', 'no-cache');
  const data = await broadcastService.getOverview(req.user._id);
  res.json({ success: true, ...data });
}));

router.post('/test', testLimiter, handle(async (req, res) => {
  const result = await broadcastService.start(req.user._id, req.body || {}, { test: true });
  res.status(result.duplicate ? 200 : 201).json({ success: true, ...result });
}));

router.post('/', handle(async (req, res) => {
  const result = await broadcastService.start(req.user._id, req.body || {});
  res.status(result.duplicate ? 200 : 202).json({ success: true, ...result });
}));

export default router;
