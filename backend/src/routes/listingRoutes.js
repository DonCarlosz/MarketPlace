import express from 'express';
import {
  getListings,
  getListingById,
  createListing,
  updateListing,
  deleteListing,
  getMyListings,
  updateListingStatus,
  toggleFavorite,
  getFavorites,
  renewListing,
  confirmListingAvailable,
  getListingBuyers,
  markListingSold,
  bumpListing,
  getMyListingStats,
  getBulkBatch,
} from '../controllers/listingController.js';
import { protect, optionalAuth } from '../middleware/auth.js';
import { createListingLimiter } from '../middleware/rateLimiter.js';

const router = express.Router();

router.get('/', optionalAuth, getListings);
router.get('/user/my-listings', protect, getMyListings);
router.get('/mine/stats', protect, getMyListingStats);
router.get('/bulk-batch/:batchId', protect, getBulkBatch);
router.get('/user/favorites', protect, getFavorites);
router.get('/:id', optionalAuth, getListingById);
router.post('/', protect, createListingLimiter, createListing);
router.post('/:id/favorite', protect, toggleFavorite);
router.put('/:id', protect, updateListing);
router.delete('/:id', protect, deleteListing);
router.patch('/:id/status', protect, updateListingStatus);
// Goods lifecycle (G10). Each handler rejects services.
router.post('/:id/renew', protect, renewListing);
router.post('/:id/confirm-available', protect, confirmListingAvailable);
router.get('/:id/buyers', protect, getListingBuyers);
router.post('/:id/mark-sold', protect, markListingSold);
router.post('/:id/bump', protect, bumpListing);

export default router;
