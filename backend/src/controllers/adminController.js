import mongoose from 'mongoose';
import User from '../models/User.js';
import Listing from '../models/Listing.js';
import Report from '../models/Report.js';
import Conversation, { buildListingSnapshot } from '../models/Conversation.js';
import LogisticsPartner from '../models/LogisticsPartner.js';
import AdminAuditLog from '../models/AdminAuditLog.js';
import { escapeRegex } from '../utils/sanitize.js';
import { deleteMediaAsset, deleteMediaAssets } from '../services/mediaStorageService.js';
import {
  invalidateListingsCache,
  invalidateSellerStatsCache,
} from './listingController.js';
import {
  getLogisticsSettings,
  invalidateLogisticsCache,
  sanitizePartnerPayload,
  saveLogisticsSettings,
} from '../services/logisticsService.js';
import { computeExpiresAt } from '../services/listingLifecycleService.js';
import { ensureVapidConfigured } from '../services/pushService.js';

const recordAudit = async (req, { action, targetType, targetId = '', summary, metadata = {} }) => {
  try {
    await AdminAuditLog.create({
      actor: req.user._id,
      action,
      targetType,
      targetId: String(targetId || ''),
      summary: String(summary || action).slice(0, 300),
      metadata,
    });
  } catch (err) {
    console.warn(`Admin audit log failed (${action}):`, err.message);
  }
};

// Shared helper to delete a listing cleanly with conversation snapshot + media + favorites cleanup
const performCleanListingDelete = async (listing, io) => {
  const urls = (listing.images || []).map((img) => img?.url).filter(Boolean);
  let orphanUrls = urls;
  if (urls.length > 0) {
    const shared = await Listing.find({ _id: { $ne: listing._id }, 'images.url': { $in: urls } })
      .select('images.url')
      .lean();
    const usedElsewhere = new Set(
      shared.flatMap((l) => (l.images || []).map((i) => i?.url).filter(Boolean))
    );
    orphanUrls = urls.filter((u) => !usedElsewhere.has(u));
  }

  await Conversation.updateMany(
    { listing: listing._id },
    {
      $set: {
        listingSnapshot: { ...buildListingSnapshot(listing), image: '' },
        listingRemovedAt: new Date(),
      },
    }
  ).catch(() => {});

  await listing.deleteOne();
  User.updateMany({ favorites: listing._id }, { $pull: { favorites: listing._id } }).catch(() => {});
  if (orphanUrls.length > 0) {
    deleteMediaAssets(orphanUrls, { ownerId: listing.seller }).catch(() => {});
  }

  invalidateListingsCache(listing.bulkBatchId ? null : listing._id.toString());
  invalidateSellerStatsCache(listing.seller);

  if (io) {
    io.emit('listing_deleted', { id: listing._id.toString() });
  }
};

// =============================================================================
// 1. OVERVIEW & AUDIT LOGS
// =============================================================================

// @desc    Admin dashboard KPIs, queues, and platform health
// @route   GET /api/admin/overview
export const getAdminOverview = async (req, res, next) => {
  try {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const [
      totalUsers,
      newUsers7d,
      verifiedUsers,
      suspendedUsers,
      adminUsers,
      listingStatusAgg,
      activeModeAgg,
      pendingReports,
      investigatingReports,
      totalReports,
      activeLogistics,
      pausedLogistics,
      logisticsClicksAgg,
      recentReports,
      recentListings,
      topLogistics,
      logisticsSettings,
      webPushReady,
    ] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ createdAt: { $gte: sevenDaysAgo } }),
      User.countDocuments({ isVerified: true }),
      User.countDocuments({ isSuspended: true }),
      User.countDocuments({ role: { $in: ['admin', 'moderator'] } }),
      Listing.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Listing.aggregate([
        { $match: { status: 'active' } },
        { $group: { _id: '$mode', count: { $sum: 1 } } },
      ]),
      Report.countDocuments({ status: 'pending' }),
      Report.countDocuments({ status: 'investigating' }),
      Report.countDocuments(),
      LogisticsPartner.countDocuments({ isActive: true }),
      LogisticsPartner.countDocuments({ isActive: false }),
      LogisticsPartner.aggregate([{ $group: { _id: null, clicks: { $sum: '$contactClicks' } } }]),
      Report.find({ status: { $in: ['pending', 'investigating'] } })
        .sort({ createdAt: -1 })
        .limit(6)
        .populate('reporter', 'name email')
        .populate('targetId')
        .lean(),
      Listing.find()
        .sort({ createdAt: -1 })
        .limit(6)
        .populate('seller', 'name email isVerified')
        .select('title price priceType mode status location.city location.state images seller createdAt')
        .lean(),
      LogisticsPartner.find()
        .sort({ contactClicks: -1, isFeatured: -1, createdAt: -1 })
        .limit(6)
        .select('name baseState baseCity serviceScope contacts.phone contactClicks isActive isFeatured')
        .lean(),
      getLogisticsSettings(),
      ensureVapidConfigured()
        .then((keys) => Boolean(keys?.publicKey && keys?.privateKey))
        .catch(() => false),
    ]);

    const listingByStatus = {};
    for (const row of listingStatusAgg) listingByStatus[row._id || 'unknown'] = row.count;

    const activeByMode = { 'second-hand': 0, new: 0, service: 0 };
    for (const row of activeModeAgg) {
      if (row._id && activeByMode[row._id] !== undefined) activeByMode[row._id] = row.count;
    }

    res.json({
      success: true,
      metrics: {
        users: {
          total: totalUsers,
          new7d: newUsers7d,
          verified: verifiedUsers,
          suspended: suspendedUsers,
          staff: adminUsers,
        },
        listings: {
          total: Object.values(listingByStatus).reduce((a, b) => a + b, 0),
          active: listingByStatus.active || 0,
          inactive: listingByStatus.inactive || 0,
          sold: (listingByStatus.sold || 0) + (listingByStatus.completed || 0),
          byMode: activeByMode,
        },
        reports: {
          pending: pendingReports,
          investigating: investigatingReports,
          open: pendingReports + investigatingReports,
          total: totalReports,
        },
        logistics: {
          enabled: logisticsSettings.enabled,
          active: activeLogistics,
          paused: pausedLogistics,
          total: activeLogistics + pausedLogistics,
          totalClicks: logisticsClicksAgg[0]?.clicks || 0,
        },
      },
      queues: {
        recentReports,
        recentListings,
        topLogistics,
      },
      health: {
        database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
        cloudinary: Boolean(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY),
        webPush: Boolean(webPushReady),
        aiAssistant: Boolean(process.env.GEMINI_API_KEY),
        uptimeSeconds: Math.round(process.uptime()),
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get admin audit log timeline
// @route   GET /api/admin/audit-logs
export const getAdminAuditLogs = async (req, res, next) => {
  try {
    const { targetType = 'all', page = '1', limit = '40' } = req.query;
    const pageNum = Math.max(1, Number.parseInt(page, 10) || 1);
    const limitNum = Math.max(1, Math.min(100, Number.parseInt(limit, 10) || 40));

    const filter = {};
    if (targetType && targetType !== 'all') {
      filter.targetType = targetType;
    }

    const [logs, total] = await Promise.all([
      AdminAuditLog.find(filter)
        .sort({ createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .populate('actor', 'name email role')
        .lean(),
      AdminAuditLog.countDocuments(filter),
    ]);

    res.json({
      success: true,
      logs,
      total,
      page: pageNum,
      pages: Math.max(1, Math.ceil(total / limitNum)),
    });
  } catch (error) {
    next(error);
  }
};

// =============================================================================
// 2. LOGISTICS CMS (DYNAMIC PARTNER & SETTINGS MANAGEMENT)
// =============================================================================

// @desc    List all logistics partners (including paused & private internalNotes)
// @route   GET /api/admin/logistics
export const getAdminLogistics = async (req, res, next) => {
  try {
    const { search = '', state = '', scope = 'all', status = 'all' } = req.query;
    const filter = {};

    if (status === 'active') filter.isActive = true;
    else if (status === 'paused') filter.isActive = false;

    if (scope && scope !== 'all' && ['local', 'interstate', 'both'].includes(scope)) {
      filter.serviceScope = scope;
    }

    if (state && state !== 'all') {
      filter.$or = [{ baseState: state }, { travelStates: state }, { nationwide: true }];
    }

    if (typeof search === 'string' && search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), 'i');
      const searchOr = [
        { name: rx },
        { contactPerson: rx },
        { baseState: rx },
        { baseCity: rx },
        { baseLga: rx },
        { 'contacts.phone': rx },
        { 'contacts.secondaryPhone': rx },
        { 'contacts.officeAddress': rx },
        { coverageAreas: rx },
        { travelStates: rx },
      ];
      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, { $or: searchOr }];
        delete filter.$or;
      } else {
        filter.$or = searchOr;
      }
    }

    const [partners, settings] = await Promise.all([
      LogisticsPartner.find(filter)
        .select('+internalNotes')
        .sort({ isActive: -1, isFeatured: -1, priority: -1, createdAt: -1 })
        .populate('updatedBy', 'name email')
        .lean(),
      getLogisticsSettings(),
    ]);

    res.json({
      success: true,
      partners,
      settings,
      total: partners.length,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Create a new vetted logistics partner
// @route   POST /api/admin/logistics
export const createAdminLogistics = async (req, res, next) => {
  try {
    const { errors, data } = sanitizePartnerPayload(req.body);
    if (errors.length > 0) {
      return res.status(400).json({ success: false, message: errors[0], errors });
    }

    const partner = await LogisticsPartner.create({
      ...data,
      verifiedBy: req.user._id,
      verifiedAt: new Date(),
      createdBy: req.user._id,
      updatedBy: req.user._id,
    });

    invalidateLogisticsCache();
    await recordAudit(req, {
      action: 'logistics.create',
      targetType: 'logistics',
      targetId: partner._id,
      summary: `Added logistics partner "${partner.name}" (${partner.baseState}, ${partner.serviceScope})`,
    });

    const full = await LogisticsPartner.findById(partner._id).select('+internalNotes').lean();
    res.status(201).json({ success: true, partner: full });
  } catch (error) {
    next(error);
  }
};

// @desc    Update an existing logistics partner
// @route   PUT /api/admin/logistics/:id
export const updateAdminLogistics = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid partner ID' });
    }

    const existing = await LogisticsPartner.findById(id).select('+internalNotes');
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Logistics partner not found' });
    }

    const { errors, data } = sanitizePartnerPayload(req.body);
    if (errors.length > 0) {
      return res.status(400).json({ success: false, message: errors[0], errors });
    }

    const previousAvatar = existing.avatar || '';
    Object.assign(existing, data, { updatedBy: req.user._id });
    await existing.save();

    if (previousAvatar && previousAvatar !== existing.avatar) {
      deleteMediaAsset(previousAvatar, { ownerId: req.user._id }).catch(() => {});
    }

    invalidateLogisticsCache();
    await recordAudit(req, {
      action: 'logistics.update',
      targetType: 'logistics',
      targetId: existing._id,
      summary: `Updated logistics partner "${existing.name}" (${existing.baseState})`,
    });

    const full = await LogisticsPartner.findById(existing._id).select('+internalNotes').lean();
    res.json({ success: true, partner: full });
  } catch (error) {
    next(error);
  }
};

// @desc    Quick toggle Active / Paused for a logistics partner
// @route   PATCH /api/admin/logistics/:id/toggle
export const toggleAdminLogistics = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid partner ID' });
    }

    const partner = await LogisticsPartner.findById(id).select('+internalNotes');
    if (!partner) {
      return res.status(404).json({ success: false, message: 'Logistics partner not found' });
    }

    partner.isActive =
      req.body?.isActive !== undefined ? Boolean(req.body.isActive) : !partner.isActive;
    partner.updatedBy = req.user._id;
    await partner.save();

    invalidateLogisticsCache();
    await recordAudit(req, {
      action: partner.isActive ? 'logistics.activate' : 'logistics.pause',
      targetType: 'logistics',
      targetId: partner._id,
      summary: `${partner.isActive ? 'Activated' : 'Paused'} logistics partner "${partner.name}"`,
    });

    res.json({ success: true, partner });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete a logistics partner permanently
// @route   DELETE /api/admin/logistics/:id
export const deleteAdminLogistics = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid partner ID' });
    }

    const partner = await LogisticsPartner.findById(id);
    if (!partner) {
      return res.status(404).json({ success: false, message: 'Logistics partner not found' });
    }

    const { name, avatar } = partner;
    await partner.deleteOne();
    if (avatar) {
      deleteMediaAsset(avatar, { ownerId: req.user._id }).catch(() => {});
    }

    invalidateLogisticsCache();
    await recordAudit(req, {
      action: 'logistics.delete',
      targetType: 'logistics',
      targetId: id,
      summary: `Deleted logistics partner "${name}"`,
    });

    res.json({ success: true, message: 'Logistics partner deleted.' });
  } catch (error) {
    next(error);
  }
};

// @desc    Get global logistics settings
// @route   GET /api/admin/settings/logistics
export const getAdminLogisticsSettings = async (req, res, next) => {
  try {
    const settings = await getLogisticsSettings();
    res.json({ success: true, settings });
  } catch (error) {
    next(error);
  }
};

// @desc    Update global logistics settings
// @route   PUT /api/admin/settings/logistics
export const updateAdminLogisticsSettings = async (req, res, next) => {
  try {
    const settings = await saveLogisticsSettings(req.body || {});
    await recordAudit(req, {
      action: 'settings.logistics_update',
      targetType: 'settings',
      targetId: 'logistics_settings',
      summary: `Updated logistics settings (enabled=${settings.enabled})`,
    });
    res.json({ success: true, settings });
  } catch (error) {
    next(error);
  }
};

// =============================================================================
// 3. SAFETY REPORTS MODERATION
// =============================================================================

// @desc    List reports with filters and populated targets
// @route   GET /api/admin/reports
export const getAdminReports = async (req, res, next) => {
  try {
    const { status = 'all', targetType = 'all', page = '1', limit = '30' } = req.query;
    const pageNum = Math.max(1, Number.parseInt(page, 10) || 1);
    const limitNum = Math.max(1, Math.min(100, Number.parseInt(limit, 10) || 30));

    const filter = {};
    if (status && status !== 'all') filter.status = status;
    if (targetType && targetType !== 'all') filter.targetType = targetType;

    const [reports, total, statusCountsAgg] = await Promise.all([
      Report.find(filter)
        .sort({ createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .populate('reporter', 'name email avatar')
        .populate('resolvedBy', 'name email')
        .populate('targetId')
        .lean(),
      Report.countDocuments(filter),
      Report.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    ]);

    // Populate seller info when targetType === 'listing'
    const sellerIds = new Set();
    for (const r of reports) {
      if (r.targetType === 'listing' && r.targetId?.seller) {
        sellerIds.add(String(r.targetId.seller));
      }
    }
    if (sellerIds.size > 0) {
      const sellers = await User.find({ _id: { $in: Array.from(sellerIds) } })
        .select('name email isVerified isSuspended')
        .lean();
      const sellerMap = new Map(sellers.map((s) => [String(s._id), s]));
      for (const r of reports) {
        if (r.targetType === 'listing' && r.targetId?.seller) {
          r.targetSeller = sellerMap.get(String(r.targetId.seller)) || null;
        }
      }
    }

    const counts = { pending: 0, investigating: 0, resolved: 0, dismissed: 0 };
    for (const row of statusCountsAgg) {
      if (row._id && counts[row._id] !== undefined) counts[row._id] = row.count;
    }

    res.json({
      success: true,
      reports,
      counts,
      total,
      page: pageNum,
      pages: Math.max(1, Math.ceil(total / limitNum)),
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Resolve/update a report and optionally apply direct moderation action
// @route   PATCH /api/admin/reports/:id
export const resolveAdminReport = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid report ID' });
    }

    const report = await Report.findById(id);
    if (!report) {
      return res.status(404).json({ success: false, message: 'Report not found' });
    }

    const { status, resolutionNotes = '', action = 'none' } = req.body || {};
    const validStatuses = ['pending', 'investigating', 'resolved', 'dismissed'];
    if (status && !validStatuses.includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid report status' });
    }

    const io = req.app.get('io');
    let actionTaken = report.actionTaken || 'none';

    if (action === 'pause_listing' && report.targetType === 'listing') {
      const listing = await Listing.findById(report.targetId);
      if (listing && listing.status !== 'inactive') {
        listing.status = 'inactive';
        await listing.save();
        invalidateListingsCache(listing.bulkBatchId ? null : listing._id.toString());
        invalidateSellerStatsCache(listing.seller);
        if (io) io.emit('listing_status_changed', { id: listing._id, status: 'inactive' });
      }
      actionTaken = 'listing_paused';
    } else if (action === 'delete_listing' && report.targetType === 'listing') {
      const listing = await Listing.findById(report.targetId);
      if (listing) {
        await performCleanListingDelete(listing, io);
      }
      actionTaken = 'listing_deleted';
    } else if (action === 'suspend_user') {
      let targetUserId = report.targetType === 'user' ? report.targetId : null;
      if (!targetUserId && report.targetType === 'listing') {
        const listing = await Listing.findById(report.targetId).select('seller').lean();
        targetUserId = listing?.seller || null;
      }
      if (targetUserId && String(targetUserId) !== String(req.user._id)) {
        const targetUser = await User.findById(targetUserId);
        if (targetUser && targetUser.role !== 'admin') {
          targetUser.isSuspended = true;
          targetUser.suspendedAt = new Date();
          targetUser.suspendedReason =
            typeof resolutionNotes === 'string' && resolutionNotes.trim()
              ? resolutionNotes.trim().slice(0, 300)
              : `Suspended following safety report (${report.reason})`;
          targetUser.suspendedBy = req.user._id;
          targetUser.refreshTokens = [];
          targetUser.tokenVersion = (Number(targetUser.tokenVersion) || 0) + 1;
          await targetUser.save();
          await Listing.updateMany(
            { seller: targetUser._id, status: 'active' },
            { $set: { status: 'inactive' } }
          );
          invalidateListingsCache();
          invalidateSellerStatsCache(targetUser._id);
          actionTaken = 'user_suspended';
        }
      }
    } else if (action === 'warning_noted') {
      actionTaken = 'warning_noted';
    }

    if (status) report.status = status;
    else if (action !== 'none') report.status = 'resolved';

    if (typeof resolutionNotes === 'string') {
      report.resolutionNotes = resolutionNotes.trim().slice(0, 1000);
    }
    report.actionTaken = actionTaken;
    if (report.status === 'resolved' || report.status === 'dismissed') {
      report.resolvedBy = req.user._id;
      report.resolvedAt = new Date();
    }
    await report.save();

    await recordAudit(req, {
      action: `report.${report.status}`,
      targetType: 'report',
      targetId: report._id,
      summary: `Marked ${report.targetType} report as ${report.status} (action: ${actionTaken})`,
      metadata: { reason: report.reason, actionTaken },
    });

    const populated = await Report.findById(report._id)
      .populate('reporter', 'name email avatar')
      .populate('resolvedBy', 'name email')
      .populate('targetId')
      .lean();

    res.json({ success: true, report: populated });
  } catch (error) {
    next(error);
  }
};

// =============================================================================
// 4. LISTINGS MODERATION
// =============================================================================

// @desc    Search and inspect all listings across all statuses
// @route   GET /api/admin/listings
export const getAdminListings = async (req, res, next) => {
  try {
    const {
      search = '',
      status = 'all',
      mode = 'all',
      state = 'all',
      page = '1',
      limit = '30',
    } = req.query;

    const pageNum = Math.max(1, Number.parseInt(page, 10) || 1);
    const limitNum = Math.max(1, Math.min(100, Number.parseInt(limit, 10) || 30));
    const filter = {};

    if (status && status !== 'all') filter.status = status;
    if (mode && mode !== 'all') filter.mode = mode;
    if (state && state !== 'all') filter['location.state'] = state;

    if (typeof search === 'string' && search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), 'i');
      const matchingSellers = await User.find({ $or: [{ name: rx }, { email: rx }] })
        .select('_id')
        .limit(30)
        .lean();
      filter.$or = [
        { title: rx },
        { category: rx },
        { 'location.city': rx },
        { 'location.state': rx },
        ...(matchingSellers.length ? [{ seller: { $in: matchingSellers.map((s) => s._id) } }] : []),
      ];
    }

    const [listings, total] = await Promise.all([
      Listing.find(filter)
        .sort({ createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .populate('seller', 'name email isVerified isSuspended')
        .select(
          'title price priceType mode category condition status location images views favoritesCount expiresAt createdAt seller'
        )
        .lean(),
      Listing.countDocuments(filter),
    ]);

    res.json({
      success: true,
      listings,
      total,
      page: pageNum,
      pages: Math.max(1, Math.ceil(total / limitNum)),
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Admin update listing status (pause, reactivate/renew, mark sold/completed)
// @route   PATCH /api/admin/listings/:id/status
export const updateAdminListingStatus = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status } = req.body || {};
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid listing ID' });
    }
    const validStatuses = ['active', 'inactive', 'sold', 'completed'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid listing status' });
    }

    const listing = await Listing.findById(id);
    if (!listing) {
      return res.status(404).json({ success: false, message: 'Listing not found' });
    }

    const prevStatus = listing.status;
    listing.status = status;
    if (status === 'active') {
      listing.expiresAt = computeExpiresAt(listing.mode);
      listing.expiryWarnedAt = null;
      listing.expiredAt = null;
    }
    await listing.save();

    invalidateListingsCache(listing.bulkBatchId ? null : listing._id.toString());
    invalidateSellerStatsCache(listing.seller);

    const io = req.app.get('io');
    if (io) {
      io.emit('listing_status_changed', { id: listing._id, status: listing.status });
    }

    await recordAudit(req, {
      action: 'listing.status_change',
      targetType: 'listing',
      targetId: listing._id,
      summary: `Changed "${listing.title}" status from ${prevStatus} to ${status}`,
    });

    res.json({ success: true, listing });
  } catch (error) {
    next(error);
  }
};

// @desc    Admin delete listing permanently
// @route   DELETE /api/admin/listings/:id
export const deleteAdminListing = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid listing ID' });
    }

    const listing = await Listing.findById(id);
    if (!listing) {
      return res.status(404).json({ success: false, message: 'Listing not found' });
    }

    const title = listing.title;
    await performCleanListingDelete(listing, req.app.get('io'));

    await recordAudit(req, {
      action: 'listing.delete',
      targetType: 'listing',
      targetId: id,
      summary: `Deleted listing "${title}"`,
    });

    res.json({ success: true, message: 'Listing deleted permanently.' });
  } catch (error) {
    next(error);
  }
};

// =============================================================================
// 5. USERS & TRUST MANAGEMENT
// =============================================================================

// @desc    Search and list users with listing & report counts
// @route   GET /api/admin/users
export const getAdminUsers = async (req, res, next) => {
  try {
    const { search = '', filter: filterMode = 'all', page = '1', limit = '30' } = req.query;
    const pageNum = Math.max(1, Number.parseInt(page, 10) || 1);
    const limitNum = Math.max(1, Math.min(100, Number.parseInt(limit, 10) || 30));

    const query = {};
    if (filterMode === 'verified') query.isVerified = true;
    else if (filterMode === 'suspended') query.isSuspended = true;
    else if (filterMode === 'staff') query.role = { $in: ['admin', 'moderator'] };

    if (typeof search === 'string' && search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), 'i');
      query.$or = [
        { name: rx },
        { email: rx },
        { phone: rx },
        { 'location.city': rx },
      ];
    }

    const [users, total] = await Promise.all([
      User.find(query)
        .sort({ createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .select(
          'name email phone avatar location role isVerified isSuspended suspendedAt suspendedReason feedbackScore lastSeenAt createdAt'
        )
        .lean(),
      User.countDocuments(query),
    ]);

    const userIds = users.map((u) => u._id);
    const [listingCounts, reportCounts] = await Promise.all([
      Listing.aggregate([
        { $match: { seller: { $in: userIds } } },
        {
          $group: {
            _id: '$seller',
            total: { $sum: 1 },
            active: { $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } },
          },
        },
      ]),
      Report.aggregate([
        { $match: { targetType: 'user', targetId: { $in: userIds } } },
        { $group: { _id: '$targetId', count: { $sum: 1 } } },
      ]),
    ]);

    const listingMap = new Map(listingCounts.map((r) => [String(r._id), r]));
    const reportMap = new Map(reportCounts.map((r) => [String(r._id), r.count]));

    const enriched = users.map((u) => ({
      ...u,
      stats: {
        totalListings: listingMap.get(String(u._id))?.total || 0,
        activeListings: listingMap.get(String(u._id))?.active || 0,
        reportsAgainst: reportMap.get(String(u._id)) || 0,
      },
    }));

    res.json({
      success: true,
      users: enriched,
      total,
      page: pageNum,
      pages: Math.max(1, Math.ceil(total / limitNum)),
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Toggle user verification badge
// @route   PATCH /api/admin/users/:id/verify
export const toggleAdminUserVerify = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid user ID' });
    }

    const user = await User.findById(id).select('-refreshTokens');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    user.isVerified =
      req.body?.isVerified !== undefined ? Boolean(req.body.isVerified) : !user.isVerified;
    await user.save();

    await recordAudit(req, {
      action: user.isVerified ? 'user.verify' : 'user.unverify',
      targetType: 'user',
      targetId: user._id,
      summary: `${user.isVerified ? 'Verified' : 'Unverified'} user ${user.email}`,
    });

    res.json({ success: true, user });
  } catch (error) {
    next(error);
  }
};

// @desc    Suspend or unsuspend a user (immediate session revocation + optional listing pause)
// @route   PATCH /api/admin/users/:id/suspend
export const toggleAdminUserSuspend = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid user ID' });
    }

    if (String(id) === String(req.user._id)) {
      return res.status(400).json({ success: false, message: 'You cannot suspend your own account.' });
    }

    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const nextSuspended =
      req.body?.suspended !== undefined ? Boolean(req.body.suspended) : !user.isSuspended;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : '';
    const pauseListings = req.body?.pauseListings !== false;

    if (nextSuspended && user.role === 'admin') {
      const otherAdmins = await User.countDocuments({
        _id: { $ne: user._id },
        role: 'admin',
        isSuspended: { $ne: true },
      });
      if (otherAdmins === 0) {
        return res.status(400).json({
          success: false,
          message: 'Cannot suspend the last active admin account.',
        });
      }
    }

    user.isSuspended = nextSuspended;
    user.suspendedAt = nextSuspended ? new Date() : null;
    user.suspendedReason = nextSuspended ? reason : '';
    user.suspendedBy = nextSuspended ? req.user._id : null;

    if (nextSuspended) {
      // Immediate session revocation across all tabs/devices
      user.refreshTokens = [];
      user.tokenVersion = (Number(user.tokenVersion) || 0) + 1;
    }
    await user.save();

    let pausedCount = 0;
    if (nextSuspended && pauseListings) {
      const resPause = await Listing.updateMany(
        { seller: user._id, status: 'active' },
        { $set: { status: 'inactive' } }
      );
      pausedCount = resPause.modifiedCount || 0;
      if (pausedCount > 0) {
        invalidateListingsCache();
        invalidateSellerStatsCache(user._id);
      }
    }

    await recordAudit(req, {
      action: nextSuspended ? 'user.suspend' : 'user.unsuspend',
      targetType: 'user',
      targetId: user._id,
      summary: `${nextSuspended ? 'Suspended' : 'Unsuspended'} ${user.email}${
        pausedCount > 0 ? ` (paused ${pausedCount} active listings)` : ''
      }`,
      metadata: { reason, pausedCount },
    });

    const sanitized = await User.findById(user._id).select('-refreshTokens').lean();
    res.json({ success: true, user: sanitized, pausedListings: pausedCount });
  } catch (error) {
    next(error);
  }
};

// @desc    Update a user's role (admin only; prevents removing the last active admin)
// @route   PATCH /api/admin/users/:id/role
export const updateAdminUserRole = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { role } = req.body || {};
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid user ID' });
    }
    if (!['user', 'moderator', 'admin'].includes(role)) {
      return res.status(400).json({ success: false, message: 'Invalid role' });
    }

    const user = await User.findById(id).select('-refreshTokens');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (user.role === 'admin' && role !== 'admin') {
      if (String(user._id) === String(req.user._id)) {
        return res.status(400).json({
          success: false,
          message: 'You cannot demote your own admin account while signed in.',
        });
      }
      const otherAdmins = await User.countDocuments({
        _id: { $ne: user._id },
        role: 'admin',
        isSuspended: { $ne: true },
      });
      if (otherAdmins === 0) {
        return res.status(400).json({
          success: false,
          message: 'Cannot demote the last active admin account.',
        });
      }
    }

    const prevRole = user.role || 'user';
    user.role = role;
    await user.save();

    await recordAudit(req, {
      action: 'user.role_change',
      targetType: 'user',
      targetId: user._id,
      summary: `Changed ${user.email} role from ${prevRole} to ${role}`,
    });

    res.json({ success: true, user });
  } catch (error) {
    next(error);
  }
};
