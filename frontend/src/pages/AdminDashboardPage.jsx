import React, { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import API, { resolveMediaUrl } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import BrandLogo from '../components/BrandLogo';
import ConfirmModal from '../components/ConfirmModal';
import ResponsiveSheet from '../components/ResponsiveSheet';
import LogisticsPartnerModal from '../components/admin/LogisticsPartnerModal';
import { NIGERIA_STATES } from '../shared/nigeria';
import { formatPrice } from '../utils/format';
import {
  LayoutDashboard,
  Truck,
  Flag,
  Package,
  Users,
  ScrollText,
  Plus,
  Search,
  Phone,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  PauseCircle,
  PlayCircle,
  Trash2,
  Edit3,
  ExternalLink,
  Ban,
  RefreshCw,
  LogOut,
  Store,
  AlertTriangle,
  Settings,
  Loader2,
  Lock,
  Activity,
} from 'lucide-react';

const TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'logistics', label: 'Logistics CMS', icon: Truck },
  { id: 'reports', label: 'Safety Reports', icon: Flag },
  { id: 'listings', label: 'Listings', icon: Package },
  { id: 'users', label: 'Users & Trust', icon: Users },
  { id: 'audit', label: 'Audit Log', icon: ScrollText },
];

const formatDateShort = (val) => {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};

export default function AdminDashboardPage() {
  const { user, loading: authLoading, openAuthModal, logout } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState('overview');

  // Overview state
  const [overview, setOverview] = useState(null);
  const [loadingOverview, setLoadingOverview] = useState(true);

  // Logistics CMS state
  const [partners, setPartners] = useState([]);
  const [loadingPartners, setLoadingPartners] = useState(false);
  const [partnerSearch, setPartnerSearch] = useState('');
  const [partnerStateFilter, setPartnerStateFilter] = useState('all');
  const [partnerScopeFilter, setPartnerScopeFilter] = useState('all');
  const [partnerModalOpen, setPartnerModalOpen] = useState(false);
  const [editingPartner, setEditingPartner] = useState(null);
  const [logisticsSettings, setLogisticsSettings] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  // Reports state
  const [reports, setReports] = useState([]);
  const [reportCounts, setReportCounts] = useState({});
  const [reportStatusFilter, setReportStatusFilter] = useState('pending');
  const [loadingReports, setLoadingReports] = useState(false);
  const [selectedReport, setSelectedReport] = useState(null);
  const [reportNotes, setReportNotes] = useState('');
  const [resolvingReport, setResolvingReport] = useState(false);

  // Listings state
  const [listings, setListings] = useState([]);
  const [listingsTotal, setListingsTotal] = useState(0);
  const [listingSearch, setListingSearch] = useState('');
  const [listingStatusFilter, setListingStatusFilter] = useState('all');
  const [listingModeFilter, setListingModeFilter] = useState('all');
  const [loadingListings, setLoadingListings] = useState(false);

  // Users state
  const [usersList, setUsersList] = useState([]);
  const [usersTotal, setUsersTotal] = useState(0);
  const [userSearch, setUserSearch] = useState('');
  const [userFilter, setUserFilter] = useState('all');
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [suspendTarget, setSuspendTarget] = useState(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [suspendPauseListings, setSuspendPauseListings] = useState(true);
  const [suspendingBusy, setSuspendingBusy] = useState(false);

  // Audit logs state
  const [auditLogs, setAuditLogs] = useState([]);
  const [auditTypeFilter, setAuditTypeFilter] = useState('all');
  const [loadingAudit, setLoadingAudit] = useState(false);

  // Generic confirm modal
  const [confirmState, setConfirmState] = useState({
    isOpen: false,
    title: '',
    message: '',
    confirmText: 'Confirm',
    variant: 'danger',
    onConfirm: () => {},
  });

  const isAdmin = user?.role === 'admin';

  // Fetchers
  const fetchOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const res = await API.get('/admin/overview');
      if (res.data?.success) setOverview(res.data);
    } catch (err) {
      showToast(err.response?.data?.message || 'Could not load overview metrics.', 'error');
    } finally {
      setLoadingOverview(false);
    }
  }, [showToast]);

  const fetchPartners = useCallback(async () => {
    setLoadingPartners(true);
    try {
      const res = await API.get('/admin/logistics', {
        params: {
          search: partnerSearch.trim() || undefined,
          state: partnerStateFilter !== 'all' ? partnerStateFilter : undefined,
          scope: partnerScopeFilter !== 'all' ? partnerScopeFilter : undefined,
        },
      });
      if (res.data?.success) {
        setPartners(res.data.partners || []);
        if (res.data.settings) setLogisticsSettings(res.data.settings);
      }
    } catch (err) {
      showToast(err.response?.data?.message || 'Could not load logistics partners.', 'error');
    } finally {
      setLoadingPartners(false);
    }
  }, [partnerSearch, partnerStateFilter, partnerScopeFilter, showToast]);

  const fetchReports = useCallback(async () => {
    setLoadingReports(true);
    try {
      const res = await API.get('/admin/reports', {
        params: { status: reportStatusFilter },
      });
      if (res.data?.success) {
        setReports(res.data.reports || []);
        setReportCounts(res.data.counts || {});
      }
    } catch (err) {
      showToast(err.response?.data?.message || 'Could not load reports.', 'error');
    } finally {
      setLoadingReports(false);
    }
  }, [reportStatusFilter, showToast]);

  const fetchListings = useCallback(async () => {
    setLoadingListings(true);
    try {
      const res = await API.get('/admin/listings', {
        params: {
          search: listingSearch.trim() || undefined,
          status: listingStatusFilter,
          mode: listingModeFilter,
        },
      });
      if (res.data?.success) {
        setListings(res.data.listings || []);
        setListingsTotal(res.data.total || 0);
      }
    } catch (err) {
      showToast(err.response?.data?.message || 'Could not load listings.', 'error');
    } finally {
      setLoadingListings(false);
    }
  }, [listingSearch, listingStatusFilter, listingModeFilter, showToast]);

  const fetchUsers = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const res = await API.get('/admin/users', {
        params: {
          search: userSearch.trim() || undefined,
          filter: userFilter,
        },
      });
      if (res.data?.success) {
        setUsersList(res.data.users || []);
        setUsersTotal(res.data.total || 0);
      }
    } catch (err) {
      showToast(err.response?.data?.message || 'Could not load users.', 'error');
    } finally {
      setLoadingUsers(false);
    }
  }, [userSearch, userFilter, showToast]);

  const fetchAuditLogs = useCallback(async () => {
    setLoadingAudit(true);
    try {
      const res = await API.get('/admin/audit-logs', {
        params: { targetType: auditTypeFilter },
      });
      if (res.data?.success) setAuditLogs(res.data.logs || []);
    } catch (err) {
      showToast(err.response?.data?.message || 'Could not load audit logs.', 'error');
    } finally {
      setLoadingAudit(false);
    }
  }, [auditTypeFilter, showToast]);

  useEffect(() => {
    if (!isAdmin) return;
    fetchOverview();
  }, [isAdmin, fetchOverview]);

  useEffect(() => {
    if (!isAdmin) return;
    if (activeTab === 'logistics') fetchPartners();
    else if (activeTab === 'reports') fetchReports();
    else if (activeTab === 'listings') fetchListings();
    else if (activeTab === 'users') fetchUsers();
    else if (activeTab === 'audit') fetchAuditLogs();
  }, [isAdmin, activeTab, fetchPartners, fetchReports, fetchListings, fetchUsers, fetchAuditLogs]);

  // Actions
  const handleTogglePartner = async (partner) => {
    try {
      const res = await API.patch(`/admin/logistics/${partner._id}/toggle`);
      if (res.data?.success) {
        setPartners((prev) =>
          prev.map((p) => (p._id === partner._id ? { ...p, isActive: res.data.partner.isActive } : p))
        );
        showToast(
          res.data.partner.isActive ? `${partner.name} is now active.` : `${partner.name} paused.`,
          'success'
        );
        fetchOverview();
      }
    } catch (err) {
      showToast(err.response?.data?.message || 'Failed to update partner status.', 'error');
    }
  };

  const promptDeletePartner = (partner) => {
    setConfirmState({
      isOpen: true,
      title: `Delete ${partner.name}?`,
      message: 'This removes the logistics partner from oBuy permanently. You can pause them instead if temporary.',
      confirmText: 'Delete Partner',
      variant: 'danger',
      onConfirm: async () => {
        try {
          await API.delete(`/admin/logistics/${partner._id}`);
          setPartners((prev) => prev.filter((p) => p._id !== partner._id));
          showToast('Logistics partner deleted.', 'info');
          fetchOverview();
        } catch (err) {
          showToast(err.response?.data?.message || 'Failed to delete partner.', 'error');
        } finally {
          setConfirmState((prev) => ({ ...prev, isOpen: false }));
        }
      },
    });
  };

  const handleSaveLogisticsSettings = async (e) => {
    e.preventDefault();
    if (!logisticsSettings) return;
    setSavingSettings(true);
    try {
      const res = await API.put('/admin/settings/logistics', logisticsSettings);
      if (res.data?.success) {
        setLogisticsSettings(res.data.settings);
        showToast('Logistics settings updated live.', 'success');
        fetchOverview();
      }
    } catch (err) {
      showToast(err.response?.data?.message || 'Could not save settings.', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleReportAction = async ({ status, action = 'none' }) => {
    if (!selectedReport) return;
    setResolvingReport(true);
    try {
      const res = await API.patch(`/admin/reports/${selectedReport._id}`, {
        status,
        resolutionNotes: reportNotes,
        action,
      });
      if (res.data?.success) {
        showToast('Report updated.', 'success');
        setSelectedReport(null);
        setReportNotes('');
        fetchReports();
        fetchOverview();
      }
    } catch (err) {
      showToast(err.response?.data?.message || 'Could not update report.', 'error');
    } finally {
      setResolvingReport(false);
    }
  };

  const handleListingStatusChange = async (listing, nextStatus) => {
    try {
      const res = await API.patch(`/admin/listings/${listing._id}/status`, { status: nextStatus });
      if (res.data?.success) {
        setListings((prev) =>
          prev.map((l) => (l._id === listing._id ? { ...l, status: nextStatus } : l))
        );
        showToast(`Listing marked as ${nextStatus}.`, 'success');
        fetchOverview();
      }
    } catch (err) {
      showToast(err.response?.data?.message || 'Could not update listing.', 'error');
    }
  };

  const promptDeleteListing = (listing) => {
    setConfirmState({
      isOpen: true,
      title: `Delete "${listing.title}"?`,
      message: 'This permanently deletes the listing and cleans up its media. Existing buyer chats are preserved with a "Listing removed" note.',
      confirmText: 'Delete Listing',
      variant: 'danger',
      onConfirm: async () => {
        try {
          await API.delete(`/admin/listings/${listing._id}`);
          setListings((prev) => prev.filter((l) => l._id !== listing._id));
          showToast('Listing permanently deleted.', 'info');
          fetchOverview();
        } catch (err) {
          showToast(err.response?.data?.message || 'Could not delete listing.', 'error');
        } finally {
          setConfirmState((prev) => ({ ...prev, isOpen: false }));
        }
      },
    });
  };

  const handleToggleUserVerify = async (u) => {
    try {
      const res = await API.patch(`/admin/users/${u._id}/verify`);
      if (res.data?.success) {
        setUsersList((prev) =>
          prev.map((x) => (x._id === u._id ? { ...x, isVerified: res.data.user.isVerified } : x))
        );
        showToast(res.data.user.isVerified ? `${u.name} verified.` : `${u.name} unverified.`, 'success');
      }
    } catch (err) {
      showToast(err.response?.data?.message || 'Could not update verification.', 'error');
    }
  };

  const handleConfirmSuspend = async (e) => {
    e.preventDefault();
    if (!suspendTarget) return;
    setSuspendingBusy(true);
    try {
      const nextSuspended = !suspendTarget.isSuspended;
      const res = await API.patch(`/admin/users/${suspendTarget._id}/suspend`, {
        suspended: nextSuspended,
        reason: suspendReason.trim(),
        pauseListings: suspendPauseListings,
      });
      if (res.data?.success) {
        setUsersList((prev) =>
          prev.map((x) => (x._id === suspendTarget._id ? { ...x, ...res.data.user } : x))
        );
        showToast(
          nextSuspended
            ? `${suspendTarget.name} suspended and logged out.`
            : `${suspendTarget.name} unsuspended.`,
          'success'
        );
        setSuspendTarget(null);
        setSuspendReason('');
        fetchOverview();
      }
    } catch (err) {
      showToast(err.response?.data?.message || 'Could not update suspension.', 'error');
    } finally {
      setSuspendingBusy(false);
    }
  };

  const handleRoleChange = async (u, nextRole) => {
    try {
      const res = await API.patch(`/admin/users/${u._id}/role`, { role: nextRole });
      if (res.data?.success) {
        setUsersList((prev) =>
          prev.map((x) => (x._id === u._id ? { ...x, role: res.data.user.role } : x))
        );
        showToast(`${u.name} role updated to ${nextRole}.`, 'success');
      }
    } catch (err) {
      showToast(err.response?.data?.message || 'Could not change role.', 'error');
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/', { replace: true });
  };

  // Auth Gate
  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <Loader2 className="w-7 h-7 text-brand-600 animate-spin" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-sm w-full bg-white border border-slate-200 rounded-3xl p-7 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-slate-900 text-white flex items-center justify-center mx-auto">
            <ShieldCheck className="w-6 h-6 text-brand-400" />
          </div>
          <h1 className="text-lg font-black text-slate-900">oBuy Admin Control Center</h1>
          <p className="text-xs text-slate-500">Sign in with your administrator credentials to continue.</p>
          <button
            type="button"
            onClick={() => openAuthModal('login')}
            className="w-full py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition cursor-pointer"
          >
            Sign In
          </button>
          <Link to="/" className="block text-xs font-semibold text-slate-500 hover:text-slate-900">
            Return to Marketplace
          </Link>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-sm w-full bg-white border border-slate-200 rounded-3xl p-7 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-black text-slate-900">Admin Access Only</h1>
          <p className="text-xs text-slate-500">
            Your account ({user.email}) does not have administrator permissions.
          </p>
          <Link
            to="/"
            className="inline-flex items-center justify-center w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition"
          >
            Back to oBuy Marketplace
          </Link>
        </div>
      </div>
    );
  }

  const openReportsCount = overview?.metrics?.reports?.open || 0;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Dedicated Admin Top Bar */}
      <header className="sticky top-0 z-30 bg-slate-950 text-white border-b border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandLogo variant="badge" size="sm" showWordmark={false} />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-black tracking-tight truncate">oBuy Admin</span>
                <span className="px-1.5 py-0.5 rounded bg-brand-600 text-[9px] font-black uppercase">
                  Control
                </span>
              </div>
              <p className="text-[10px] text-slate-400 truncate hidden sm:block">{user.email}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/market"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-bold transition"
            >
              <Store className="w-3.5 h-3.5 text-brand-400" />
              <span className="hidden sm:inline">View Marketplace</span>
              <span className="sm:hidden">Market</span>
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border border-rose-500/30 text-xs font-bold transition cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Log Out</span>
            </button>
          </div>
        </div>

        {/* Navigation Tab Bar */}
        <div className="bg-white border-b border-slate-200 text-slate-700">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 flex items-center gap-1 overflow-x-auto no-scrollbar py-2">
            {TABS.map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition cursor-pointer shrink-0 ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                  {t.id === 'reports' && openReportsCount > 0 && (
                    <span className="ml-0.5 px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black leading-none">
                      {openReportsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 space-y-5">
        {/* ================= OVERVIEW TAB ================= */}
        {activeTab === 'overview' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-lg sm:text-xl font-black text-slate-900">Platform Overview</h1>
                <p className="text-xs text-slate-500">Live marketplace metrics, logistics demand, and moderation queues.</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingPartner(null);
                    setActiveTab('logistics');
                    setPartnerModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Logistics Agent</span>
                </button>
                <button
                  type="button"
                  onClick={fetchOverview}
                  className="p-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                  title="Refresh metrics"
                >
                  <RefreshCw className={`w-4 h-4 ${loadingOverview ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {loadingOverview && !overview ? (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-28 rounded-2xl bg-white border border-slate-200 obuy-shimmer" />
                ))}
              </div>
            ) : overview ? (
              <>
                {/* 4 KPI Cards */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                  <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-1">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Users</p>
                    <p className="text-2xl font-black text-slate-900">{overview.metrics.users.total}</p>
                    <p className="text-[11px] text-slate-500">
                      +{overview.metrics.users.new7d} (7d) · {overview.metrics.users.suspended} suspended
                    </p>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-1">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Active Listings</p>
                    <p className="text-2xl font-black text-slate-900">{overview.metrics.listings.active}</p>
                    <p className="text-[11px] text-slate-500">
                      {overview.metrics.listings.inactive} paused · {overview.metrics.listings.sold} sold
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveTab('reports')}
                    className="bg-white border border-slate-200 hover:border-rose-300 rounded-2xl p-4 space-y-1 text-left transition cursor-pointer"
                  >
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Open Reports</p>
                    <p
                      className={`text-2xl font-black ${
                        overview.metrics.reports.open > 0 ? 'text-rose-600' : 'text-emerald-600'
                      }`}
                    >
                      {overview.metrics.reports.open}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {overview.metrics.reports.pending} pending · {overview.metrics.reports.total} total
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('logistics')}
                    className="bg-white border border-slate-200 hover:border-brand-300 rounded-2xl p-4 space-y-1 text-left transition cursor-pointer"
                  >
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Logistics Agents</p>
                    <p className="text-2xl font-black text-brand-600">{overview.metrics.logistics.active}</p>
                    <p className="text-[11px] text-slate-500">
                      {overview.metrics.logistics.totalClicks} call taps ·{' '}
                      {overview.metrics.logistics.enabled ? 'Live' : 'Paused'}
                    </p>
                  </button>
                </div>

                {/* System Health Strip */}
                <div className="bg-white border border-slate-200 rounded-2xl p-3.5 flex flex-wrap items-center gap-2 text-[11px] font-bold">
                  <span className="inline-flex items-center gap-1.5 text-slate-500 mr-1">
                    <Activity className="w-3.5 h-3.5 text-slate-400" />
                    Platform Health:
                  </span>
                  {[
                    { label: 'MongoDB', ok: overview.health.database === 'connected' },
                    { label: 'Cloudinary', ok: overview.health.cloudinary },
                    { label: 'Web Push', ok: overview.health.webPush },
                    { label: 'oBuy AI', ok: overview.health.aiAssistant },
                  ].map((h) => (
                    <span
                      key={h.label}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border ${
                        h.ok
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-slate-100 border-slate-200 text-slate-500'
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${h.ok ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                      {h.label}
                    </span>
                  ))}
                </div>

                {/* Action Queues */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  {/* Open Reports Queue */}
                  <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-xs font-black uppercase tracking-wider text-slate-500">
                        Open Safety Reports
                      </h2>
                      <button
                        type="button"
                        onClick={() => setActiveTab('reports')}
                        className="text-[11px] font-bold text-brand-600 hover:underline cursor-pointer"
                      >
                        Manage
                      </button>
                    </div>
                    {overview.queues.recentReports.length === 0 ? (
                      <p className="text-xs text-slate-400 py-4 text-center">All clear — no open reports.</p>
                    ) : (
                      <div className="space-y-2">
                        {overview.queues.recentReports.map((r) => (
                          <button
                            key={r._id}
                            type="button"
                            onClick={() => {
                              setActiveTab('reports');
                              setSelectedReport(r);
                              setReportNotes(r.resolutionNotes || '');
                            }}
                            className="w-full p-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200/70 text-left space-y-0.5 cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-900 capitalize truncate">
                                {r.reason.replace('-', ' ')} ({r.targetType})
                              </span>
                              <span className="text-[10px] font-bold text-rose-600 uppercase">{r.status}</span>
                            </div>
                            <p className="text-[11px] text-slate-500 truncate">
                              By {r.reporter?.name || 'Member'} · {formatDateShort(r.createdAt)}
                            </p>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Top Logistics Queue */}
                  <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-xs font-black uppercase tracking-wider text-slate-500">
                        Top Logistics Agents
                      </h2>
                      <button
                        type="button"
                        onClick={() => setActiveTab('logistics')}
                        className="text-[11px] font-bold text-brand-600 hover:underline cursor-pointer"
                      >
                        Manage
                      </button>
                    </div>
                    {overview.queues.topLogistics.length === 0 ? (
                      <div className="py-4 text-center space-y-2">
                        <p className="text-xs text-slate-400">No logistics agents added yet.</p>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPartner(null);
                            setActiveTab('logistics');
                            setPartnerModalOpen(true);
                          }}
                          className="text-xs font-bold text-brand-600 hover:underline cursor-pointer"
                        >
                          + Add first agent
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {overview.queues.topLogistics.map((p) => (
                          <div
                            key={p._id}
                            className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">{p.name}</p>
                              <p className="text-[11px] text-slate-500 truncate">
                                {p.baseCity || p.baseState} · {p.contacts?.phone}
                              </p>
                            </div>
                            <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[10px] font-bold text-slate-700 shrink-0">
                              {p.contactClicks || 0} calls
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Recent Listings Queue */}
                  <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-xs font-black uppercase tracking-wider text-slate-500">
                        Recent Listings
                      </h2>
                      <button
                        type="button"
                        onClick={() => setActiveTab('listings')}
                        className="text-[11px] font-bold text-brand-600 hover:underline cursor-pointer"
                      >
                        View all
                      </button>
                    </div>
                    <div className="space-y-2">
                      {overview.queues.recentListings.map((l) => (
                        <div
                          key={l._id}
                          className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 truncate">{l.title}</p>
                            <p className="text-[11px] text-slate-500 truncate">
                              {formatPrice(l.price, l.priceType)} · {l.seller?.name || 'Seller'}
                            </p>
                          </div>
                          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-600 shrink-0">
                            {l.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        )}

        {/* ================= LOGISTICS CMS TAB ================= */}
        {activeTab === 'logistics' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-lg sm:text-xl font-black text-slate-900">Trusted Logistics CMS</h1>
                <p className="text-xs text-slate-500">
                  Add, edit, or pause delivery agents anytime — updates go live immediately with zero code changes.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSettingsOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-200 text-xs font-bold cursor-pointer"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>Global Settings</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingPartner(null);
                    setPartnerModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Agent</span>
                </button>
              </div>
            </div>

            {/* Collapsible Global Logistics Settings */}
            {settingsOpen && logisticsSettings && (
              <form
                onSubmit={handleSaveLogisticsSettings}
                className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-black uppercase tracking-wider text-slate-500">
                    Global Logistics Settings
                  </h2>
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(logisticsSettings.enabled)}
                      onChange={(e) =>
                        setLogisticsSettings((prev) => ({ ...prev, enabled: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-brand-600"
                    />
                    <span>Logistics Feature Enabled</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Public Headline</label>
                    <input
                      type="text"
                      value={logisticsSettings.headline || ''}
                      onChange={(e) =>
                        setLogisticsSettings((prev) => ({ ...prev, headline: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Agent Onboarding Contact (Optional)
                    </label>
                    <input
                      type="text"
                      value={logisticsSettings.onboardingContact || ''}
                      onChange={(e) =>
                        setLogisticsSettings((prev) => ({ ...prev, onboardingContact: e.target.value }))
                      }
                      placeholder="e.g. Call 0803... to partner with oBuy"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Public Subheadline</label>
                  <input
                    type="text"
                    value={logisticsSettings.subheadline || ''}
                    onChange={(e) =>
                      setLogisticsSettings((prev) => ({ ...prev, subheadline: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Safety Notice Copy</label>
                  <textarea
                    rows={2}
                    value={logisticsSettings.safetyNotice || ''}
                    onChange={(e) =>
                      setLogisticsSettings((prev) => ({ ...prev, safetyNotice: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                  >
                    {savingSettings ? 'Saving...' : 'Save Settings'}
                  </button>
                </div>
              </form>
            )}

            {/* Filter Bar */}
            <div className="bg-white border border-slate-200 rounded-2xl p-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={partnerSearch}
                  onChange={(e) => setPartnerSearch(e.target.value)}
                  placeholder="Search agent, phone, city..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                />
              </div>
              <select
                value={partnerStateFilter}
                onChange={(e) => setPartnerStateFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold"
              >
                <option value="all">All States</option>
                {NIGERIA_STATES.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.label}
                  </option>
                ))}
              </select>
              <select
                value={partnerScopeFilter}
                onChange={(e) => setPartnerScopeFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold"
              >
                <option value="all">All Scopes</option>
                <option value="local">Local Only</option>
                <option value="interstate">Inter-State Travel</option>
                <option value="both">Local & Inter-State</option>
              </select>
            </div>

            {/* Partners List */}
            {loadingPartners ? (
              <div className="py-12 flex justify-center">
                <Loader2 className="w-6 h-6 text-brand-600 animate-spin" />
              </div>
            ) : partners.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
                <Truck className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-sm font-bold text-slate-800">No logistics agents yet</p>
                <p className="text-xs text-slate-500">
                  Add your vetted riders and inter-state delivery contacts so buyers and sellers can call them directly.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setEditingPartner(null);
                    setPartnerModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add First Logistics Agent</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {partners.map((p) => (
                  <div
                    key={p._id}
                    className={`bg-white border rounded-2xl p-4 space-y-3 ${
                      p.isActive ? 'border-slate-200' : 'border-amber-200 bg-amber-50/30'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-11 h-11 rounded-xl bg-brand-50 border border-brand-200/80 text-brand-600 flex items-center justify-center shrink-0 overflow-hidden">
                          {p.avatar ? (
                            <img src={resolveMediaUrl(p.avatar)} alt="" className="w-full h-full object-cover" />
                          ) : (
                            <Truck className="w-5 h-5" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="text-sm font-black text-slate-900 truncate">{p.name}</h3>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                p.isActive
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-amber-100 text-amber-800 border border-amber-200'
                              }`}
                            >
                              {p.isActive ? 'Active' : 'Paused'}
                            </span>
                            {p.isFeatured && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-brand-50 text-brand-700 border border-brand-200">
                                Featured
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-semibold text-slate-700 mt-0.5 flex items-center gap-1">
                            <Phone className="w-3 h-3 text-brand-600" />
                            <span>{p.contacts?.phone}</span>
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {[p.baseCity, p.baseState].filter(Boolean).join(', ')} · {p.serviceScope}
                            {p.nationwide ? ' · Nationwide' : ''}
                          </p>
                        </div>
                      </div>

                      <span className="px-2 py-1 rounded-lg bg-slate-100 text-slate-700 text-[10px] font-bold shrink-0">
                        {p.contactClicks || 0} calls
                      </span>
                    </div>

                    {p.travelStates?.length > 0 && (
                      <p className="text-[11px] text-slate-600">
                        <span className="font-bold">Travels to:</span> {p.travelStates.join(', ')}
                      </p>
                    )}

                    {p.internalNotes && (
                      <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200/80 rounded-xl px-2.5 py-1.5 flex items-start gap-1.5">
                        <Lock className="w-3 h-3 text-amber-700 shrink-0 mt-0.5" />
                        <span>{p.internalNotes}</span>
                      </p>
                    )}

                    <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPartner(p);
                          setPartnerModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleTogglePartner(p)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
                      >
                        {p.isActive ? (
                          <>
                            <PauseCircle className="w-3.5 h-3.5 text-amber-600" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <PlayCircle className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Activate</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => promptDeletePartner(p)}
                        className="ml-auto inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-rose-600 hover:bg-rose-50 text-xs font-bold cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ================= SAFETY REPORTS TAB ================= */}
        {activeTab === 'reports' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-lg sm:text-xl font-black text-slate-900">Safety Reports Moderation</h1>
                <p className="text-xs text-slate-500">Review user/listing reports and take direct enforcement action.</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {['pending', 'investigating', 'resolved', 'dismissed', 'all'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setReportStatusFilter(st)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold capitalize border cursor-pointer ${
                      reportStatusFilter === st
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {st}
                    {st !== 'all' && reportCounts[st] > 0 ? ` (${reportCounts[st]})` : ''}
                  </button>
                ))}
              </div>
            </div>

            {loadingReports ? (
              <div className="py-12 flex justify-center">
                <Loader2 className="w-6 h-6 text-brand-600 animate-spin" />
              </div>
            ) : reports.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
                No {reportStatusFilter === 'all' ? '' : reportStatusFilter} safety reports found.
              </div>
            ) : (
              <div className="space-y-3">
                {reports.map((r) => (
                  <div
                    key={r._id}
                    className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-bold uppercase">
                          {r.reason.replace('-', ' ')}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold uppercase">
                          {r.targetType}
                        </span>
                        <span className="text-[11px] font-bold text-slate-500 capitalize">
                          Status: {r.status}
                        </span>
                      </div>
                      <p className="text-sm font-black text-slate-900 truncate">
                        {r.targetType === 'listing'
                          ? r.targetId?.title || 'Deleted listing'
                          : r.targetId?.name || r.targetId?.email || 'Deleted user'}
                      </p>
                      {r.details && <p className="text-xs text-slate-600 line-clamp-2">{r.details}</p>}
                      <p className="text-[11px] text-slate-400">
                        Reported by {r.reporter?.name || 'Member'} ({r.reporter?.email || '—'}) ·{' '}
                        {formatDateShort(r.createdAt)}
                        {r.actionTaken && r.actionTaken !== 'none' ? ` · Action: ${r.actionTaken}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {r.targetType === 'listing' && r.targetId?._id && (
                        <Link
                          to={`/listing/${r.targetId._id}`}
                          target="_blank"
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Inspect</span>
                        </Link>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedReport(r);
                          setReportNotes(r.resolutionNotes || '');
                        }}
                        className="px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                      >
                        Review & Act
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ================= LISTINGS MODERATION TAB ================= */}
        {activeTab === 'listings' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h1 className="text-lg sm:text-xl font-black text-slate-900">
                  Listings Management ({listingsTotal})
                </h1>
                <p className="text-xs text-slate-500">
                  Inspect, edit, pause, renew, or delete any listing across all statuses.
                </p>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={listingSearch}
                  onChange={(e) => setListingSearch(e.target.value)}
                  placeholder="Search title, category, seller..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                />
              </div>
              <select
                value={listingStatusFilter}
                onChange={(e) => setListingStatusFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold"
              >
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="inactive">Paused / Expired</option>
                <option value="sold">Sold</option>
                <option value="completed">Completed</option>
              </select>
              <select
                value={listingModeFilter}
                onChange={(e) => setListingModeFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold"
              >
                <option value="all">All Modes</option>
                <option value="second-hand">Second-Hand</option>
                <option value="new">Brand-New</option>
                <option value="service">Services</option>
              </select>
            </div>

            {loadingListings ? (
              <div className="py-12 flex justify-center">
                <Loader2 className="w-6 h-6 text-brand-600 animate-spin" />
              </div>
            ) : listings.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
                No listings match these filters.
              </div>
            ) : (
              <div className="space-y-2.5">
                {listings.map((l) => (
                  <div
                    key={l._id}
                    className="bg-white border border-slate-200 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200 overflow-hidden shrink-0">
                        {l.images?.[0]?.url && (
                          <img
                            src={resolveMediaUrl(l.images[0].url)}
                            alt=""
                            className="w-full h-full object-cover"
                            loading="lazy"
                          />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-xs sm:text-sm font-black text-slate-900 truncate">{l.title}</p>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              l.status === 'active'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : l.status === 'inactive'
                                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                  : 'bg-slate-100 text-slate-600 border border-slate-200'
                            }`}
                          >
                            {l.status}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 truncate">
                          {formatPrice(l.price, l.priceType)} · {l.mode} · {l.location?.city || l.location?.state || 'Nigeria'} ·{' '}
                          {l.seller?.name || 'Unknown'} ({l.seller?.email || '—'})
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <Link
                        to={`/listing/${l._id}`}
                        target="_blank"
                        className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold"
                      >
                        Open
                      </Link>
                      <Link
                        to={`/edit/${l._id}`}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold"
                      >
                        Edit
                      </Link>
                      {l.status === 'active' ? (
                        <button
                          type="button"
                          onClick={() => handleListingStatusChange(l, 'inactive')}
                          className="px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-bold cursor-pointer"
                        >
                          Pause
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleListingStatusChange(l, 'active')}
                          className="px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-bold cursor-pointer"
                        >
                          Activate
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => promptDeleteListing(l)}
                        className="p-1.5 rounded-xl text-rose-600 hover:bg-rose-50 cursor-pointer"
                        title="Delete permanently"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ================= USERS & TRUST TAB ================= */}
        {activeTab === 'users' && (
          <div className="space-y-4">
            <div>
              <h1 className="text-lg sm:text-xl font-black text-slate-900">
                Users & Trust ({usersTotal})
              </h1>
              <p className="text-xs text-slate-500">
                Verify trusted sellers, suspend bad actors (immediate lockout), or hand over admin roles.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search name, email, phone, city..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'all', label: 'All' },
                  { id: 'verified', label: 'Verified' },
                  { id: 'suspended', label: 'Suspended' },
                  { id: 'staff', label: 'Admins' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setUserFilter(f.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                      userFilter === f.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {loadingUsers ? (
              <div className="py-12 flex justify-center">
                <Loader2 className="w-6 h-6 text-brand-600 animate-spin" />
              </div>
            ) : (
              <div className="space-y-2.5">
                {usersList.map((u) => {
                  const isSelf = String(u._id) === String(user._id || user.id);
                  return (
                    <div
                      key={u._id}
                      className={`bg-white border rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                        u.isSuspended ? 'border-rose-200 bg-rose-50/30' : 'border-slate-200'
                      }`}
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-sm font-black text-slate-900 truncate">{u.name}</p>
                          {u.isVerified && (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          )}
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold uppercase">
                            {u.role || 'user'}
                          </span>
                          {u.isSuspended && (
                            <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-bold uppercase">
                              Suspended
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 truncate">{u.email}</p>
                        <p className="text-[11px] text-slate-400">
                          {u.stats?.activeListings || 0} active / {u.stats?.totalListings || 0} total listings ·{' '}
                          {u.stats?.reportsAgainst || 0} reports · Joined {formatDateShort(u.createdAt)}
                        </p>
                        {u.isSuspended && u.suspendedReason && (
                          <p className="text-[11px] font-semibold text-rose-700">
                            Reason: {u.suspendedReason}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleToggleUserVerify(u)}
                          className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold cursor-pointer"
                        >
                          {u.isVerified ? 'Unverify' : 'Verify'}
                        </button>

                        {!isSelf && (
                          <>
                            <select
                              value={u.role || 'user'}
                              onChange={(e) => handleRoleChange(u, e.target.value)}
                              aria-label={`Change role for ${u.name}`}
                              className="px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] font-bold text-slate-700"
                            >
                              <option value="user">Role: User</option>
                              <option value="moderator">Role: Moderator</option>
                              <option value="admin">Role: Admin</option>
                            </select>

                            <button
                              type="button"
                              onClick={() => {
                                setSuspendTarget(u);
                                setSuspendReason(u.suspendedReason || '');
                                setSuspendPauseListings(true);
                              }}
                              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer ${
                                u.isSuspended
                                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                  : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
                              }`}
                            >
                              <Ban className="w-3.5 h-3.5" />
                              <span>{u.isSuspended ? 'Unsuspend' : 'Suspend'}</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================= AUDIT LOG TAB ================= */}
        {activeTab === 'audit' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h1 className="text-lg sm:text-xl font-black text-slate-900">Admin Audit Log</h1>
                <p className="text-xs text-slate-500">Every logistics update, moderation action, and account change.</p>
              </div>
              <select
                value={auditTypeFilter}
                onChange={(e) => setAuditTypeFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold"
              >
                <option value="all">All Categories</option>
                <option value="logistics">Logistics</option>
                <option value="report">Reports</option>
                <option value="listing">Listings</option>
                <option value="user">Users</option>
                <option value="settings">Settings</option>
              </select>
            </div>

            {loadingAudit ? (
              <div className="py-12 flex justify-center">
                <Loader2 className="w-6 h-6 text-brand-600 animate-spin" />
              </div>
            ) : auditLogs.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
                No audit entries recorded yet.
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
                {auditLogs.map((log) => (
                  <div key={log._id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold uppercase">
                          {log.targetType}
                        </span>
                        <span className="text-xs font-bold text-slate-900">{log.summary}</span>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        By {log.actor?.name || log.actor?.email || 'Admin'} · {log.action}
                      </p>
                    </div>
                    <span className="text-[11px] text-slate-400 shrink-0">
                      {formatDateShort(log.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Add / Edit Logistics Partner Modal */}
      <LogisticsPartnerModal
        open={partnerModalOpen}
        onClose={() => {
          setPartnerModalOpen(false);
          setEditingPartner(null);
        }}
        partner={editingPartner}
        onSaved={() => {
          showToast(editingPartner ? 'Logistics partner updated.' : 'Logistics partner published live.', 'success');
          fetchPartners();
          fetchOverview();
        }}
      />

      {/* Review Report Drawer */}
      <ResponsiveSheet
        open={Boolean(selectedReport)}
        onClose={() => setSelectedReport(null)}
        title="Review Safety Report"
        description={
          selectedReport
            ? `${selectedReport.reason.replace('-', ' ')} · Target: ${selectedReport.targetType}`
            : ''
        }
        maxWidth="max-w-lg"
        bodyClassName="px-5 pt-3 pb-6 space-y-4"
      >
        {selectedReport && (
          <>
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
              <p className="font-bold text-slate-900">
                Target:{' '}
                {selectedReport.targetType === 'listing'
                  ? selectedReport.targetId?.title || 'Deleted listing'
                  : selectedReport.targetId?.name || selectedReport.targetId?.email || 'Deleted user'}
              </p>
              <p className="text-slate-600">
                Details: {selectedReport.details || 'No additional details provided.'}
              </p>
              <p className="text-[11px] text-slate-400">
                Reporter: {selectedReport.reporter?.name} ({selectedReport.reporter?.email})
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Resolution Notes</label>
              <textarea
                rows={3}
                value={reportNotes}
                onChange={(e) => setReportNotes(e.target.value)}
                placeholder="Document what you checked and the reason for your decision..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-brand-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={resolvingReport}
                onClick={() => handleReportAction({ status: 'investigating', action: 'none' })}
                className="py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
              >
                Mark Investigating
              </button>
              <button
                type="button"
                disabled={resolvingReport}
                onClick={() => handleReportAction({ status: 'dismissed', action: 'none' })}
                className="py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Dismiss Report
              </button>
              {selectedReport.targetType === 'listing' && (
                <>
                  <button
                    type="button"
                    disabled={resolvingReport}
                    onClick={() => handleReportAction({ status: 'resolved', action: 'pause_listing' })}
                    className="py-2 px-3 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-bold cursor-pointer"
                  >
                    Pause Listing & Resolve
                  </button>
                  <button
                    type="button"
                    disabled={resolvingReport}
                    onClick={() => handleReportAction({ status: 'resolved', action: 'delete_listing' })}
                    className="py-2 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
                  >
                    Delete Listing & Resolve
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={resolvingReport}
                onClick={() => handleReportAction({ status: 'resolved', action: 'suspend_user' })}
                className="col-span-2 py-2.5 px-3 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold cursor-pointer"
              >
                Suspend Account & Pause Their Listings
              </button>
            </div>
          </>
        )}
      </ResponsiveSheet>

      {/* Suspend / Unsuspend User Modal */}
      <ResponsiveSheet
        open={Boolean(suspendTarget)}
        onClose={() => setSuspendTarget(null)}
        title={suspendTarget?.isSuspended ? `Unsuspend ${suspendTarget?.name}?` : `Suspend ${suspendTarget?.name}?`}
        description={
          suspendTarget?.isSuspended
            ? 'They will be able to log in and use oBuy again.'
            : 'They will be signed out immediately across all devices.'
        }
        maxWidth="max-w-md"
        bodyClassName="px-5 pt-3 pb-6"
      >
        {suspendTarget && (
          <form onSubmit={handleConfirmSuspend} className="space-y-4">
            {!suspendTarget.isSuspended && (
              <>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Reason shown to user
                  </label>
                  <textarea
                    rows={3}
                    value={suspendReason}
                    onChange={(e) => setSuspendReason(e.target.value)}
                    placeholder="e.g. Repeated scam reports or prohibited items..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={suspendPauseListings}
                    onChange={(e) => setSuspendPauseListings(e.target.checked)}
                    className="rounded border-slate-300 text-brand-600"
                  />
                  <span>Also pause all of their active listings</span>
                </label>
              </>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSuspendTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={suspendingBusy}
                className={`px-4 py-2 rounded-xl text-xs font-bold text-white cursor-pointer disabled:opacity-50 ${
                  suspendTarget.isSuspended
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {suspendingBusy
                  ? 'Updating...'
                  : suspendTarget.isSuspended
                    ? 'Confirm Unsuspend'
                    : 'Confirm Suspend'}
              </button>
            </div>
          </form>
        )}
      </ResponsiveSheet>

      <ConfirmModal
        isOpen={confirmState.isOpen}
        onClose={() => setConfirmState((prev) => ({ ...prev, isOpen: false }))}
        onConfirm={confirmState.onConfirm}
        title={confirmState.title}
        message={confirmState.message}
        confirmText={confirmState.confirmText}
        variant={confirmState.variant}
        icon={AlertTriangle}
      />
    </div>
  );
}
