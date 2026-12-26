import express from 'express';
import adminBroadcastRoutes from './adminBroadcastRoutes.js';
import { protect, authorize } from '../middleware/auth.js';
import { adminLimiter } from '../middleware/rateLimiter.js';
import {
  getAdminOverview,
  getAdminAuditLogs,
  getAdminLogistics,
  createAdminLogistics,
  updateAdminLogistics,
  toggleAdminLogistics,
  deleteAdminLogistics,
  getAdminLogisticsSettings,
  updateAdminLogisticsSettings,
  getAdminReports,
  resolveAdminReport,
  getAdminListings,
  updateAdminListingStatus,
  deleteAdminListing,
  getAdminUsers,
  toggleAdminUserVerify,
  toggleAdminUserSuspend,
  updateAdminUserRole,
} from '../controllers/adminController.js';

const router = express.Router();

// Currently admin-only; kept as a single list so specific routes can be opened to 'moderator' later
const ADMIN_ONLY = ['admin'];

router.use(protect, adminLimiter, authorize(...ADMIN_ONLY));

// Overview & Audit Logs
router.get('/overview', getAdminOverview);
router.get('/audit-logs', getAdminAuditLogs);

// Logistics CMS
router.get('/logistics', getAdminLogistics);
router.post('/logistics', createAdminLogistics);
router.put('/logistics/:id', updateAdminLogistics);
router.patch('/logistics/:id/toggle', toggleAdminLogistics);
router.delete('/logistics/:id', deleteAdminLogistics);
router.get('/settings/logistics', getAdminLogisticsSettings);
router.put('/settings/logistics', updateAdminLogisticsSettings);

// Safety Reports Moderation
router.get('/reports', getAdminReports);
router.patch('/reports/:id', resolveAdminReport);

// Listings Moderation
router.get('/listings', getAdminListings);
router.patch('/listings/:id/status', updateAdminListingStatus);
router.delete('/listings/:id', deleteAdminListing);

// Users & Trust Management
router.get('/users', getAdminUsers);
router.patch('/users/:id/verify', toggleAdminUserVerify);
router.patch('/users/:id/suspend', toggleAdminUserSuspend);
router.patch('/users/:id/role', authorize('admin'), updateAdminUserRole);

// Broadcast notifications
router.use('/broadcasts', authorize('admin'), adminBroadcastRoutes);

export default router;
