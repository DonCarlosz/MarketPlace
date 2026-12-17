import mongoose from 'mongoose';
import SavedSearch from '../models/SavedSearch.js';
import {
  MAX_SAVED_SEARCHES,
  normalizeSavedSearchInput,
  buildSavedSearchUrl,
} from '../services/savedSearchService.js';

const present = (doc) => {
  const plain = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const specs = plain.filters?.specs instanceof Map ? Object.fromEntries(plain.filters.specs) : plain.filters?.specs || {};
  return {
    _id: plain._id,
    name: plain.name,
    query: plain.query,
    filters: { ...plain.filters, specs },
    active: plain.active,
    newMatchCount: plain.newMatchCount || 0,
    lastNotifiedAt: plain.lastNotifiedAt,
    createdAt: plain.createdAt,
    url: buildSavedSearchUrl({ ...plain, filters: { ...plain.filters, specs } }),
  };
};

// @route GET /api/saved-searches
export const listSavedSearches = async (req, res, next) => {
  try {
    const items = await SavedSearch.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(MAX_SAVED_SEARCHES).lean();
    res.json({
      success: true,
      max: MAX_SAVED_SEARCHES,
      totalNew: items.reduce((sum, s) => sum + (s.newMatchCount || 0), 0),
      savedSearches: items.map(present),
    });
  } catch (error) {
    next(error);
  }
};

// @route POST /api/saved-searches
export const createSavedSearch = async (req, res, next) => {
  try {
    const parsed = normalizeSavedSearchInput(req.body);
    if (!parsed.ok) return res.status(400).json({ success: false, message: parsed.message });

    const existing = await SavedSearch.findOne({ user: req.user._id, signature: parsed.value.signature });
    if (existing) {
      return res.json({ success: true, duplicate: true, message: 'You already saved this search.', savedSearch: present(existing) });
    }

    const count = await SavedSearch.countDocuments({ user: req.user._id });
    if (count >= MAX_SAVED_SEARCHES) {
      return res.status(400).json({
        success: false,
        code: 'saved_search_limit',
        message: `You can keep up to ${MAX_SAVED_SEARCHES} saved searches. Delete one to add another.`,
      });
    }

    try {
      const doc = await SavedSearch.create({ user: req.user._id, ...parsed.value, lastCheckedAt: new Date() });
      return res.status(201).json({ success: true, message: 'Search saved. We will notify you about new matches.', savedSearch: present(doc) });
    } catch (err) {
      if (err?.code === 11000) {
        const dup = await SavedSearch.findOne({ user: req.user._id, signature: parsed.value.signature });
        return res.json({ success: true, duplicate: true, message: 'You already saved this search.', savedSearch: dup ? present(dup) : null });
      }
      throw err;
    }
  } catch (error) {
    next(error);
  }
};

// @route DELETE /api/saved-searches/:id
export const deleteSavedSearch = async (req, res, next) => {
  try {
    const id = String(req.params.id || '');
    if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ success: false, message: 'Invalid saved search.' });
    const result = await SavedSearch.deleteOne({ _id: id, user: req.user._id });
    if (result.deletedCount !== 1) return res.status(404).json({ success: false, message: 'Saved search not found.' });
    res.json({ success: true, message: 'Saved search deleted.' });
  } catch (error) {
    next(error);
  }
};

// @route POST /api/saved-searches/:id/seen   (clears the "new matches" badge when the user opens it)
export const markSavedSearchSeen = async (req, res, next) => {
  try {
    const id = String(req.params.id || '');
    if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ success: false, message: 'Invalid saved search.' });
    await SavedSearch.updateOne(
      { _id: id, user: req.user._id },
      { $set: { newMatchCount: 0, pendingPushCount: 0, lastCheckedAt: new Date() } }
    );
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
};
