import express from 'express';
import { protect } from '../middleware/auth.js';
import {
  listSavedSearches,
  createSavedSearch,
  deleteSavedSearch,
  markSavedSearchSeen,
} from '../controllers/savedSearchController.js';

const router = express.Router();

router.get('/', protect, listSavedSearches);
router.post('/', protect, createSavedSearch);
router.delete('/:id', protect, deleteSavedSearch);
router.post('/:id/seen', protect, markSavedSearchSeen);

export default router;
