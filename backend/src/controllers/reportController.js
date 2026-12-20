import mongoose from 'mongoose';
import Report from '../models/Report.js';
import Listing from '../models/Listing.js';
import User from '../models/User.js';
import Conversation from '../models/Conversation.js';

const VALID_TARGET_TYPES = new Set(['listing', 'user']);
const VALID_REASONS = new Set([
  'spam',
  'fraud-scam',
  'prohibited-item',
  'harassment',
  'inappropriate-content',
  'other',
]);

export const MAX_REPORTS_PER_24H = 2;
export const REPORT_WINDOW_MS = 24 * 60 * 60 * 1000;
export const DISMISSED_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export const buildCreateReport = ({
  ReportModel = Report,
  ListingModel = Listing,
  UserModel = User,
  ConversationModel = Conversation,
  now = () => Date.now(),
} = {}) => async (req, res, next) => {
  try {
    const { targetType, targetId, reason, details } = req.body || {};

    if (!VALID_TARGET_TYPES.has(targetType) || !targetId || !VALID_REASONS.has(reason)) {
      return res.status(400).json({
        success: false,
        message: 'Valid targetType (listing or user), targetId, and reason are required',
      });
    }

    const targetIdStr = String(targetId);
    if (!mongoose.Types.ObjectId.isValid(targetIdStr)) {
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

    const reporterId = req.user._id;
    const reporterIdStr = String(reporterId);

    if (targetType === 'user') {
      if (targetIdStr === reporterIdStr) {
        return res.status(400).json({
          success: false,
          message: 'You cannot report your own account.',
        });
      }

      const targetUser = await UserModel.exists({ _id: targetIdStr });
      if (!targetUser) {
        return res.status(404).json({
          success: false,
          message: 'Reported user was not found.',
        });
      }

      const sharedConversation = await ConversationModel.exists({
        participants: { $all: [reporterId, targetIdStr] },
      });

      if (!sharedConversation) {
        return res.status(403).json({
          success: false,
          message: 'You can only report a user after starting a conversation with them.',
        });
      }
    } else {
      const targetListing = await ListingModel.findById(targetIdStr).select('_id seller').lean();
      if (!targetListing) {
        return res.status(404).json({
          success: false,
          message: 'Reported listing was not found.',
        });
      }

      if (targetListing.seller && String(targetListing.seller) === reporterIdStr) {
        return res.status(400).json({
          success: false,
          message: 'You cannot report your own listing.',
        });
      }
    }

    const existingOpen = await ReportModel.findOne({
      reporter: reporterId,
      targetType,
      targetId: targetIdStr,
      status: { $in: ['pending', 'investigating'] },
    })
      .select('_id status')
      .lean();

    if (existingOpen) {
      return res.status(409).json({
        success: false,
        message: `You already have an open report for this ${targetType}. Our moderation team is reviewing it.`,
      });
    }

    const nowMs = now();
    const dismissedCutoff = new Date(nowMs - DISMISSED_COOLDOWN_MS);
    const recentlyDismissed = await ReportModel.findOne({
      reporter: reporterId,
      targetType,
      targetId: targetIdStr,
      status: 'dismissed',
      $or: [
        { resolvedAt: { $gte: dismissedCutoff } },
        { resolvedAt: null, updatedAt: { $gte: dismissedCutoff } },
        { resolvedAt: { $exists: false }, updatedAt: { $gte: dismissedCutoff } },
      ],
    })
      .select('_id resolvedAt updatedAt')
      .lean();

    if (recentlyDismissed) {
      return res.status(429).json({
        success: false,
        message: `Your previous report on this ${targetType} was recently dismissed. Please wait 24 hours before submitting another report.`,
      });
    }

    const windowStart = new Date(nowMs - REPORT_WINDOW_MS);
    const recentReportCount = await ReportModel.countDocuments({
      reporter: reporterId,
      createdAt: { $gte: windowStart },
    });

    if (recentReportCount >= MAX_REPORTS_PER_24H) {
      return res.status(429).json({
        success: false,
        message: `You have reached the daily limit of ${MAX_REPORTS_PER_24H} reports per 24 hours. Please try again later.`,
      });
    }

    const report = await ReportModel.create({
      reporter: reporterId,
      targetType,
      targetId: targetIdStr,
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

// @desc    Create a safety or content report
// @route   POST /api/reports
export const createReport = buildCreateReport();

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
