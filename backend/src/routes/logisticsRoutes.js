import express from 'express';
import {
  getPublicLogistics,
  matchLogisticsForDeal,
  trackLogisticsClick,
} from '../controllers/logisticsController.js';
import { logisticsClickLimiter } from '../middleware/rateLimiter.js';

const router = express.Router();

router.get('/', getPublicLogistics);
router.get('/match', matchLogisticsForDeal);
router.post('/:id/click', logisticsClickLimiter, trackLogisticsClick);

export default router;
