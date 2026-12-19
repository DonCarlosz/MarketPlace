import mongoose from 'mongoose';
import LogisticsPartner from '../models/LogisticsPartner.js';
import {
  evaluatePartnerMatch,
  getLogisticsSettings,
  serializePublicPartner,
} from '../services/logisticsService.js';

// @desc    List public vetted logistics partners with filters & smart ranking
// @route   GET /api/logistics
export const getPublicLogistics = async (req, res, next) => {
  try {
    const settings = await getLogisticsSettings();
    if (!settings.enabled) {
      return res.json({
        success: true,
        enabled: false,
        settings,
        partners: [],
        coveredStates: [],
        total: 0,
      });
    }

    const {
      state = '',
      pickupState = '',
      destinationState = '',
      city = '',
      scope = 'all',
      vehicle = 'all',
      search = '',
    } = req.query;

    const allActive = await LogisticsPartner.find({ isActive: true })
      .sort({ isFeatured: -1, priority: -1, createdAt: -1 })
      .lean();

    const stateSet = new Set();
    for (const p of allActive) {
      if (p.baseState) stateSet.add(p.baseState);
      for (const ts of p.travelStates || []) {
        if (ts) stateSet.add(ts);
      }
      for (const rt of p.routes || []) {
        if (rt.fromState) stateSet.add(rt.fromState);
        if (rt.toState) stateSet.add(rt.toState);
      }
    }

    const effectivePickup = String(pickupState || state || '').trim();
    const ranked = [];

    for (const raw of allActive) {
      const verdict = evaluatePartnerMatch(raw, {
        pickupState: effectivePickup,
        pickupCity: String(city || '').trim(),
        destinationState: String(destinationState || '').trim(),
        scope: String(scope || 'all').trim(),
        vehicle: String(vehicle || 'all').trim(),
        search: String(search || '').trim(),
      });
      if (verdict.matched) {
        ranked.push({
          ...serializePublicPartner(raw),
          matchScore: verdict.score,
          matchReason: verdict.matchReason,
        });
      }
    }

    ranked.sort((a, b) => {
      if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
      if (b.isFeatured !== a.isFeatured) return Number(b.isFeatured) - Number(a.isFeatured);
      return (b.priority || 0) - (a.priority || 0);
    });

    res.json({
      success: true,
      enabled: true,
      settings,
      partners: ranked,
      coveredStates: Array.from(stateSet).sort(),
      totalActiveGlobal: allActive.length,
      total: ranked.length,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Match logistics partners for a listing or chat deal (pickup + optional destination)
// @route   GET /api/logistics/match
export const matchLogisticsForDeal = async (req, res, next) => {
  try {
    const settings = await getLogisticsSettings();
    if (!settings.enabled) {
      return res.json({
        success: true,
        enabled: false,
        settings,
        partners: [],
        localCount: 0,
        interstateCount: 0,
        totalActiveGlobal: 0,
      });
    }

    const {
      pickupState = '',
      pickupCity = '',
      destinationState = '',
      limit = '12',
    } = req.query;

    const maxItems = Math.max(1, Math.min(30, Number.parseInt(limit, 10) || 12));
    const allActive = await LogisticsPartner.find({ isActive: true })
      .sort({ isFeatured: -1, priority: -1, createdAt: -1 })
      .lean();

    const matched = [];
    for (const raw of allActive) {
      const verdict = evaluatePartnerMatch(raw, {
        pickupState: String(pickupState || '').trim(),
        pickupCity: String(pickupCity || '').trim(),
        destinationState: String(destinationState || '').trim(),
      });
      if (verdict.matched) {
        matched.push({
          ...serializePublicPartner(raw),
          matchScore: verdict.score,
          matchReason: verdict.matchReason,
        });
      }
    }

    matched.sort((a, b) => b.matchScore - a.matchScore);

    const localCount = matched.filter((p) => p.serviceScope === 'local' || p.serviceScope === 'both').length;
    const interstateCount = matched.filter(
      (p) => p.serviceScope === 'interstate' || p.serviceScope === 'both'
    ).length;

    res.json({
      success: true,
      enabled: true,
      settings,
      partners: matched.slice(0, maxItems),
      localCount,
      interstateCount,
      total: matched.length,
      totalActiveGlobal: allActive.length,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Track direct Call / contact tap for partner demand analytics
// @route   POST /api/logistics/:id/click
export const trackLogisticsClick = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid logistics partner ID' });
    }
    const updated = await LogisticsPartner.findOneAndUpdate(
      { _id: id, isActive: true },
      { $inc: { contactClicks: 1 } },
      { new: true }
    )
      .select('_id contactClicks')
      .lean();

    if (!updated) {
      return res.status(404).json({ success: false, message: 'Logistics partner not found' });
    }

    res.json({ success: true, contactClicks: updated.contactClicks });
  } catch (error) {
    next(error);
  }
};
