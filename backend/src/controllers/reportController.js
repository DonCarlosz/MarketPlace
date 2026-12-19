import mongoose from 'mongoose';
import Report from '../models/Report.js';
import Listing from '../models/Listing.js';
import User from '../models/User.js';

const VALID_TARGET_TYPES = new Set(['listing', 'user']);
const VALID_REASONS = new Set([
  'spam',
  'fraud-scam',
  'prohibited-item',
  'harassment',
  'inappropriate-content',
  'other',
]);

// @desc    Create a safety or content report
// @route   POST /api/reports
export const createReport = async (req, res, next) => {
  try {
    const { targetType, targetId, reason, details } = req.body || {};

    if (!VALID_TARGET_TYPES.has(targetType) || !targetId || !VALID_REASONS.has(reason)) {
      return res.status(400).json({
        success: false,
        message: 'Valid targetType (listing or user), targetId, and reason are required',
      });
    }

    if (!mongoose.Types.ObjectId.isValid(String(targetId))) {
      return res.status(400).json({
        success: false,
        message: 'Invalid targetId',
      });
    }

    if (details !== undefined && typeof details !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Report details must be text.',
      });
    }

    const exists =
      targetType === 'listing'
        ? await Listing.exists({ _id: targetId })
        : await User.exists({ _id: targetId });

    if (!exists) {
      return res.status(404).json({
        success: false,
        message: `Reported ${targetType} was not found.`,
      });
    }

    const existingPending = await Report.findOne({
      reporter: req.user._id,
      targetType,
      targetId,
      status: 'pending',
    })
      .select('_id')
      .lean();

    if (existingPending) {
      return res.status(409).json({
        success: false,
        message: 'You already have an open report for this item. Our moderation team is reviewing it.',
      });
    }

    const report = await Report.create({
      reporter: req.user._id,
      targetType,
      targetId,
      reason,
      details: typeof details === 'string' ? details.trim().slice(0, 1000) : '',
    });

    res.status(201).json({
      success: true,
      message: 'Report submitted. Our moderation team will review this promptly.',
      report,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get reports (Admin only)
// @route   GET /api/reports
export const getReports = async (req, res, next) => {
  try {
    const safePage = Math.max(1, Math.min(500, parseInt(req.query.page, 10) || 1));
    const safeLimit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const filter = {};
    if (req.query.status && ['pending', 'investigating', 'resolved', 'dismissed'].includes(req.query.status)) {
      filter.status = req.query.status;
    }

    const [reports, total] = await Promise.all([
      Report.find(filter)
        .populate('reporter', 'name email')
        .populate({
          path: 'targetId',
          select:
            '-password -refreshTokens -pushSubscriptions -blockedUsers -failedLoginAttempts -lockUntil -tokenVersion -soldTo',
        })
        .sort({ createdAt: -1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit)
        .lean(),
      Report.countDocuments(filter),
    ]);

    res.json({
      success: true,
      count: reports.length,
      total,
      page: safePage,
      pages: Math.max(1, Math.ceil(total / safeLimit)),
      reports,
    });
  } catch (error) {
    next(error);
  }
};
