import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import API, { resolveMediaUrl } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import BrandLogo from '../components/BrandLogo';
import ConfirmModal from '../components/ConfirmModal';
import ResponsiveSheet from '../components/ResponsiveSheet';
import PullToRefresh from '../components/PullToRefresh';
import LogisticsPartnerModal from '../components/admin/LogisticsPartnerModal';
import BroadcastPanel from '../components/admin/BroadcastPanel';
import { NIGERIA_STATES } from '../shared/nigeria';
import { formatPrice } from '../utils/format';
import {
  LayoutDashboard,
  Truck,
  Flag,
  Package,
  Users,
  ScrollText,
  Megaphone,
  Plus,
  Search,
  Phone,
  ShieldCheck,
  CheckCircle2,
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
  Menu,
  X,
} from 'lucide-react';

const TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'logistics', label: 'Logistics', icon: Truck },
  { id: 'reports', label: 'Safety Reports', icon: Flag },
  { id: 'listings', label: 'Listings', icon: Package },
  { id: 'users', label: 'Users', icon: Users },
  { id: 'broadcasts', label: 'Broadcasts', icon: Megaphone },
  { id: 'audit', label: 'Audit Log', icon: ScrollText },
];

const formatDateShort = (val) => {
  if (!val) return '-';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};

const t = {
  page: 'bg-slate-50 text-slate-900',
  surface: 'bg-white',
  panel: 'bg-white border border-slate-200 rounded-2xl',
  subtleBg: 'bg-slate-50',
  hoverBg: 'hover:bg-slate-50/80',
  border: 'border-slate-200',
  divide: 'divide-slate-100',
  heading: 'text-slate-900',
  body: 'text-slate-700',
  muted: 'text-slate-500',
  input:
    'bg-white border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-brand-500',
  btnSecondary:
    'bg-white hover:bg-slate-50 text-slate-800 border border-slate-200',
  btnGhost: 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
  navActive: 'bg-brand-50 text-brand-700 font-bold',
  navIdle: 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 font-medium',
  chipActive: 'bg-slate-900 text-white border-slate-900',
  chipIdle: 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
};

export default function AdminDashboardPage() {
  const { user, loading: authLoading, openAuthModal, logout } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState('overview');
  const [menuOpen, setMenuOpen] = useState(false);

  // Close mobile menu on Escape
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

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

  // Generic confirm modal with busy guard and optional cancel restoration
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmState, setConfirmState] = useState({
    isOpen: false,
    title: '',
    message: '',
    confirmText: 'Confirm',
    variant: 'danger',
    onConfirm: null,
    onCancel: null,
  });

  const openConfirm = ({
    title,
    message,
    confirmText = 'Confirm',
    variant = 'danger',
    onConfirm,
    onCancel = null,
  }) => {
    setConfirmState({
      isOpen: true,
      title,
      message,
      confirmText,
      variant,
      onConfirm: async () => {
        setConfirmBusy(true);
        try {
          await onConfirm?.();
        } finally {
          setConfirmBusy(false);
          setConfirmState((prev) => ({ ...prev, isOpen: false, onConfirm: null, onCancel: null }));
        }
      },
      onCancel,
    });
  };

  const closeConfirm = () => {
    if (confirmBusy) return;
    const cancelCb = confirmState.onCancel;
    setConfirmState((prev) => ({ ...prev, isOpen: false, onConfirm: null, onCancel: null }));
    cancelCb?.();
  };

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

  // Actions (all critical/state-changing clicks verified via ConfirmModal)
  const selectTab = (tabId) => {
    setActiveTab(tabId);
    setMenuOpen(false);
  };

  const handleTogglePartner = (partner) => {
    const willPause = Boolean(partner.isActive);
    openConfirm({
      title: willPause ? `Pause ${partner.name}?` : `Activate ${partner.name}?`,
      message: willPause
        ? 'This agent will be hidden from the delivery directory, listings, and chat until you activate them again.'
        : 'This agent will become visible to buyers and sellers across oBuy immediately.',
      confirmText: willPause ? 'Pause Agent' : 'Activate Agent',
      variant: willPause ? 'warning' : 'primary',
      onConfirm: async () => {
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
      },
    });
  };

  const promptDeletePartner = (partner) => {
    openConfirm({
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
        }
      },
    });
  };

  const handleSaveLogisticsSettings = (e) => {
    e.preventDefault();
    if (!logisticsSettings) return;
    const isDisabling = !logisticsSettings.enabled;
    openConfirm({
      title: isDisabling ? 'Disable Logistics Globally?' : 'Save Global Logistics Settings?',
      message: isDisabling
        ? 'Turning off Logistics will hide delivery agents across /logistics, listing pages, and chat for all users until re-enabled.'
        : 'These headline and safety notice changes will go live immediately for all oBuy users.',
      confirmText: isDisabling ? 'Disable Logistics' : 'Save Settings',
      variant: isDisabling ? 'danger' : 'primary',
      onConfirm: async () => {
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
      },
    });
  };

  const executeReportAction = async (targetReport, notesText, { status, action = 'none' }) => {
    if (!targetReport) return;
    setResolvingReport(true);
    try {
      const res = await API.patch(`/admin/reports/${targetReport._id}`, {
        status,
        resolutionNotes: notesText,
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

  const handleReportAction = ({ status, action = 'none' }) => {
    if (!selectedReport) return;
    // Non-destructive "Mark Investigating" updates right away; all closing/enforcement actions require confirmation
    if (status === 'investigating' && action === 'none') {
      executeReportAction(selectedReport, reportNotes, { status, action });
      return;
    }

    const snapshotReport = selectedReport;
    const snapshotNotes = reportNotes;
    const targetName =
      snapshotReport.targetType === 'listing'
        ? snapshotReport.targetId?.title || 'this listing'
        : snapshotReport.targetId?.name || snapshotReport.targetId?.email || 'this account';

    const copyMap = {
      delete_listing: {
        title: `Delete "${targetName}" and resolve report?`,
        message: 'This permanently deletes the reported listing and cleans up its images. This cannot be undone.',
        confirmText: 'Delete Listing',
        variant: 'danger',
      },
      pause_listing: {
        title: `Pause "${targetName}" and resolve report?`,
        message: 'The listing will be hidden from the marketplace immediately until reactivated.',
        confirmText: 'Pause Listing',
        variant: 'warning',
      },
      suspend_user: {
        title: 'Suspend account & pause all their listings?',
        message: 'The reported user will be signed out immediately across all devices and all of their active listings will be paused.',
        confirmText: 'Suspend Account',
        variant: 'danger',
      },
      none: {
        title: 'Dismiss this safety report?',
        message: 'The report will be marked as dismissed without taking action on the listing or account.',
        confirmText: 'Dismiss Report',
        variant: 'warning',
      },
    };
    const cfg = copyMap[action] || copyMap.none;

    // Close the report sheet first so mobile drawers never stack, and restore if cancelled
    setSelectedReport(null);
    openConfirm({
      ...cfg,
      onConfirm: () => executeReportAction(snapshotReport, snapshotNotes, { status, action }),
      onCancel: () => {
        setSelectedReport(snapshotReport);
        setReportNotes(snapshotNotes);
      },
    });
  };

  const handleListingStatusChange = (listing, nextStatus) => {
    const isPausing = nextStatus === 'inactive';
    openConfirm({
      title: isPausing ? `Pause "${listing.title}"?` : `Activate "${listing.title}"?`,
      message: isPausing
        ? 'This listing will be hidden from the marketplace feed and search until reactivated.'
        : 'This listing will be published live to the marketplace and renewed for a fresh lifecycle.',
      confirmText: isPausing ? 'Pause Listing' : 'Activate Listing',
      variant: isPausing ? 'warning' : 'primary',
      onConfirm: async () => {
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
      },
    });
  };

  const promptDeleteListing = (listing) => {
    openConfirm({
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
        }
      },
    });
  };

  const handleToggleUserVerify = (u) => {
    const nextVerified = !u.isVerified;
    openConfirm({
      title: nextVerified ? `Verify ${u.name}?` : `Remove verification from ${u.name}?`,
      message: nextVerified
        ? `A verified badge will be shown on ${u.name}'s profile and listings.`
        : `The verified badge will be removed from ${u.name}'s profile and listings.`,
      confirmText: nextVerified ? 'Verify User' : 'Remove Verification',
      variant: nextVerified ? 'primary' : 'warning',
      onConfirm: async () => {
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
      },
    });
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

  const handleRoleChange = (u, nextRole) => {
    const currentRole = u.role || 'user';
    if (nextRole === currentRole) return;
    const isAdminGrant = nextRole === 'admin';
    openConfirm({
      title: `Change ${u.name}'s role to ${nextRole}?`,
      message: isAdminGrant
        ? `Granting Admin gives ${u.email} full control over oBuy (logistics, reports, listings, users, and roles).`
        : `This updates ${u.email} from ${currentRole} to ${nextRole}.`,
      confirmText: `Set as ${nextRole.charAt(0).toUpperCase() + nextRole.slice(1)}`,
      variant: isAdminGrant ? 'danger' : 'warning',
      onConfirm: async () => {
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
      },
    });
  };

  const handleLogout = () => {
    setMenuOpen(false);
    openConfirm({
      title: 'Log out of Admin?',
      message: 'You will be signed out of your administrator session on this device.',
      confirmText: 'Log Out',
      variant: 'danger',
      onConfirm: async () => {
        await logout();
        navigate('/', { replace: true });
      },
    });
  };

  // Auth Gate
  if (authLoading) {
    return (
      <div className={`min-h-screen flex items-center justify-center p-6 ${t.page}`}>
        <Loader2 className="w-6 h-6 text-brand-600 animate-spin" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className={`min-h-screen flex items-center justify-center p-6 ${t.page}`}>
        <div className={`max-w-sm w-full border rounded-2xl p-6 text-center space-y-4 ${t.surface} ${t.border}`}>
          <BrandLogo variant="badge" size="md" showWordmark={false} className="mx-auto" />
          <div className="space-y-1">
            <h1 className={`text-lg font-black ${t.heading}`}>oBuy Admin</h1>
            <p className={`text-xs ${t.muted}`}>Sign in with your administrator credentials to continue.</p>
          </div>
          <button
            type="button"
            onClick={() => openAuthModal('login')}
            className="w-full py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition cursor-pointer"
          >
            Sign In
          </button>
          <Link to="/" className={`block text-xs font-semibold ${t.muted}`}>
            Return to Marketplace
          </Link>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className={`min-h-screen flex items-center justify-center p-6 ${t.page}`}>
        <div className={`max-w-sm w-full border rounded-2xl p-6 text-center space-y-4 ${t.surface} ${t.border}`}>
          <Lock className="w-6 h-6 text-rose-500 mx-auto" />
          <div className="space-y-1">
            <h1 className={`text-lg font-black ${t.heading}`}>Admin Access Only</h1>
            <p className={`text-xs ${t.muted}`}>
              Your account ({user.email}) does not have administrator permissions.
            </p>
          </div>
          <Link
            to="/"
            className="inline-flex items-center justify-center w-full py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition"
          >
            Back to oBuy
          </Link>
        </div>
      </div>
    );
  }

  const openReportsCount = overview?.metrics?.reports?.open || 0;
  const activeTabMeta = TABS.find((tab) => tab.id === activeTab) || TABS[0];

  const renderSidebarNav = () => (
    <div className="flex flex-col h-full justify-between">
      <nav className="space-y-1">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => selectTab(tab.id)}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs transition cursor-pointer ${
                active ? t.navActive : t.navIdle
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="w-4 h-4 shrink-0" />
                <span>{tab.label}</span>
              </span>
              {tab.id === 'reports' && openReportsCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold leading-none">
                  {openReportsCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className={`pt-4 mt-6 border-t space-y-1 ${t.border}`}>
        <Link
          to="/market"
          onClick={() => setMenuOpen(false)}
          className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition ${t.btnGhost}`}
        >
          <Store className="w-4 h-4 shrink-0" />
          <span>View Marketplace</span>
        </Link>
        <button
          type="button"
          onClick={handleLogout}
          className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-500/10 transition cursor-pointer"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>Log Out</span>
        </button>
      </div>
    </div>
  );

  const handleAdminPullRefresh = async () => {
    const tasks = [fetchOverview()];
    if (activeTab === 'logistics') tasks.push(fetchPartners());
    else if (activeTab === 'reports') tasks.push(fetchReports());
    else if (activeTab === 'listings') tasks.push(fetchListings());
    else if (activeTab === 'users') tasks.push(fetchUsers());
    else if (activeTab === 'audit') tasks.push(fetchAuditLogs());
    await Promise.all(tasks);
  };

  return (
    <PullToRefresh
      onRefresh={handleAdminPullRefresh}
      disabled={
        menuOpen ||
        partnerModalOpen ||
        Boolean(selectedReport) ||
        Boolean(suspendTarget) ||
        confirmState.isOpen
      }
      topOffset="calc(3.85rem + env(safe-area-inset-top, 0px))"
    >
    <div className={`min-h-screen flex flex-col transition-colors ${t.page}`}>
      {/* Clean Minimal Top Bar (matches oBuy header height & restraint, zero crowding) */}
      <header
        className={`sticky top-0 z-30 border-b ${t.surface} ${t.border}`}
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link to="/admin" onClick={() => selectTab('overview')} className="flex items-center shrink-0">
              <BrandLogo variant="default" size="sm" />
            </Link>

            <span className={`text-sm font-light select-none ${t.muted}`}>/</span>
            <span className={`text-xs sm:text-sm font-bold truncate ${t.heading}`}>
              {activeTabMeta.label}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <Link
              to="/market"
              className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition ${t.btnSecondary}`}
            >
              <Store className="w-3.5 h-3.5 text-brand-600" />
              <span>Market</span>
            </Link>

            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              className={`lg:hidden p-2 -mr-1.5 rounded-xl transition cursor-pointer ${t.btnGhost}`}
              aria-label="Open admin menu"
            >
              <Menu className="w-5 h-5" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile & Tablet Slide-Over Menu Drawer (< lg) */}
      {menuOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-[9999] lg:hidden">
            <div
              className="fixed inset-0 bg-slate-950/50"
              onClick={() => setMenuOpen(false)}
            />
            <aside
              className={`fixed top-0 right-0 bottom-0 w-72 max-w-[82vw] border-l p-4 flex flex-col z-[10000] overflow-y-auto ${t.surface} ${t.border}`}
              style={{ paddingTop: 'max(1rem, env(safe-area-inset-top, 0px))' }}
            >
              <div className={`flex items-center justify-between pb-3 mb-4 border-b ${t.border}`}>
                <BrandLogo variant="default" size="sm" />
                <button
                  type="button"
                  onClick={() => setMenuOpen(false)}
                  className={`p-1.5 rounded-xl cursor-pointer ${t.btnGhost}`}
                  aria-label="Close menu"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex-1">{renderSidebarNav()}</div>
            </aside>
          </div>,
          document.body
        )}

      {/* Responsive Workspace: Persistent Sidebar on lg+, full width on mobile/tablet */}
      <div className="flex-1 max-w-7xl w-full mx-auto flex min-h-0">
        <aside className={`hidden lg:block w-60 shrink-0 border-r p-4 ${t.surface} ${t.border}`}>
          <div className="sticky top-20">{renderSidebarNav()}</div>
        </aside>

        <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-5 sm:py-6 space-y-5">
          {/* ================= OVERVIEW TAB ================= */}
          {activeTab === 'overview' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className={`text-lg sm:text-xl font-black tracking-tight ${t.heading}`}>
                    Platform Overview
                  </h1>
                  <p className={`text-xs mt-0.5 ${t.muted}`}>
                    Live marketplace metrics, logistics demand, and moderation queues.
                  </p>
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
                    <span>Add Agent</span>
                  </button>
                  <button
                    type="button"
                    onClick={fetchOverview}
                    className={`p-2 rounded-xl transition cursor-pointer ${t.btnSecondary}`}
                    title="Refresh metrics"
                  >
                    <RefreshCw className={`w-4 h-4 ${loadingOverview ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {loadingOverview && !overview ? (
                <div className={`${t.panel} p-5 grid grid-cols-2 lg:grid-cols-4 gap-4`}>
                  {[1, 2, 3, 4].map((n) => (
                    <div key={n} className="space-y-2">
                      <div className="h-3 w-16 rounded obuy-shimmer" />
                      <div className="h-7 w-14 rounded obuy-shimmer" />
                    </div>
                  ))}
                </div>
              ) : overview ? (
                <>
                  {/* Unified KPI Strip Panel (matches ListingDetailPage horizontal metrics strip) */}
                  <div
                    className={`${t.panel} overflow-hidden grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x ${t.divide}`}
                  >
                    <div className="p-4 sm:p-5">
                      <p className={`text-[11px] font-bold uppercase tracking-wider ${t.muted}`}>Users</p>
                      <p className={`text-2xl font-black mt-1 tabular-nums ${t.heading}`}>
                        {overview.metrics.users.total}
                      </p>
                      <p className={`text-[11px] mt-0.5 ${t.muted}`}>
                        +{overview.metrics.users.new7d} (7d) · {overview.metrics.users.suspended} suspended
                      </p>
                    </div>

                    <div className="p-4 sm:p-5 border-l border-slate-100 lg:border-l-0">
                      <p className={`text-[11px] font-bold uppercase tracking-wider ${t.muted}`}>Active Listings</p>
                      <p className={`text-2xl font-black mt-1 tabular-nums ${t.heading}`}>
                        {overview.metrics.listings.active}
                      </p>
                      <p className={`text-[11px] mt-0.5 ${t.muted}`}>
                        {overview.metrics.listings.inactive} paused · {overview.metrics.listings.sold} sold
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => selectTab('reports')}
                      className={`p-4 sm:p-5 text-left transition cursor-pointer ${t.hoverBg}`}
                    >
                      <p className={`text-[11px] font-bold uppercase tracking-wider ${t.muted}`}>Open Reports</p>
                      <p
                        className={`text-2xl font-black mt-1 tabular-nums ${
                          overview.metrics.reports.open > 0 ? 'text-rose-600' : t.heading
                        }`}
                      >
                        {overview.metrics.reports.open}
                      </p>
                      <p className={`text-[11px] mt-0.5 ${t.muted}`}>
                        {overview.metrics.reports.pending} pending · {overview.metrics.reports.total} total
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => selectTab('logistics')}
                      className={`p-4 sm:p-5 border-l border-slate-100 lg:border-l-0 text-left transition cursor-pointer ${t.hoverBg}`}
                    >
                      <p className={`text-[11px] font-bold uppercase tracking-wider ${t.muted}`}>Logistics</p>
                      <p className="text-2xl font-black mt-1 tabular-nums text-brand-600">
                        {overview.metrics.logistics.active}
                      </p>
                      <p className={`text-[11px] mt-0.5 ${t.muted}`}>
                        {overview.metrics.logistics.totalClicks} call taps ·{' '}
                        {overview.metrics.logistics.enabled ? 'Live' : 'Paused'}
                      </p>
                    </button>
                  </div>

                  {/* Quiet Inline Health Row */}
                  <div className={`flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-[11px] font-semibold ${t.muted}`}>
                    <span>System:</span>
                    {[
                      { label: 'MongoDB', ok: overview.health.database === 'connected' },
                      { label: 'Cloudinary', ok: overview.health.cloudinary },
                      { label: 'Web Push', ok: overview.health.webPush },
                      { label: 'oBuy AI', ok: overview.health.aiAssistant },
                    ].map((h) => (
                      <span key={h.label} className="inline-flex items-center gap-1.5">
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            h.ok ? 'bg-emerald-500' : 'bg-slate-400'
                          }`}
                        />
                        <span className={h.ok ? t.body : t.muted}>{h.label}</span>
                      </span>
                    ))}
                  </div>

                  {/* Structured 2-Column Operational Queues */}
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-5">
                    {/* Open Reports Queue */}
                    <section className={`${t.panel} overflow-hidden`}>
                      <div className="flex items-center justify-between px-4 sm:px-5 py-3 border-b border-slate-100">
                        <h2 className={`text-xs font-bold uppercase tracking-wider ${t.muted}`}>
                          Open Safety Reports
                        </h2>
                        <button
                          type="button"
                          onClick={() => selectTab('reports')}
                          className="text-xs font-bold text-brand-600 hover:underline cursor-pointer"
                        >
                          View all
                        </button>
                      </div>
                      {overview.queues.recentReports.length === 0 ? (
                        <p className={`text-xs px-4 sm:px-5 py-6 text-center ${t.muted}`}>
                          All clear. No open reports.
                        </p>
                      ) : (
                        <div className={`divide-y ${t.divide}`}>
                          {overview.queues.recentReports.map((r) => (
                            <button
                              key={r._id}
                              type="button"
                              onClick={() => {
                                setActiveTab('reports');
                                setSelectedReport(r);
                                setReportNotes(r.resolutionNotes || '');
                              }}
                              className={`w-full px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-left transition cursor-pointer ${t.hoverBg}`}
                            >
                              <div className="min-w-0">
                                <p className={`text-xs font-bold capitalize truncate ${t.heading}`}>
                                  {r.reason.replace('-', ' ')} · {r.targetType}
                                </p>
                                <p className={`text-[11px] truncate ${t.muted}`}>
                                  By {r.reporter?.name || 'Member'} · {formatDateShort(r.createdAt)}
                                </p>
                              </div>
                              <span className="text-[11px] font-bold text-rose-600 capitalize shrink-0">
                                {r.status}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </section>

                    {/* Top Logistics Agents Queue */}
                    <section className={`${t.panel} overflow-hidden`}>
                      <div className="flex items-center justify-between px-4 sm:px-5 py-3 border-b border-slate-100">
                        <h2 className={`text-xs font-bold uppercase tracking-wider ${t.muted}`}>
                          Logistics Agents
                        </h2>
                        <button
                          type="button"
                          onClick={() => selectTab('logistics')}
                          className="text-xs font-bold text-brand-600 hover:underline cursor-pointer"
                        >
                          Manage
                        </button>
                      </div>
                      {overview.queues.topLogistics.length === 0 ? (
                        <div className="px-4 sm:px-5 py-6 text-center space-y-1.5">
                          <p className={`text-xs ${t.muted}`}>No logistics agents added yet.</p>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPartner(null);
                              setActiveTab('logistics');
                              setPartnerModalOpen(true);
                            }}
                            className="text-xs font-bold text-brand-600 hover:underline cursor-pointer"
                          >
                            + Add first delivery agent
                          </button>
                        </div>
                      ) : (
                        <div className={`divide-y ${t.divide}`}>
                          {overview.queues.topLogistics.map((p) => (
                            <div
                              key={p._id}
                              className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3"
                            >
                              <div className="min-w-0">
                                <p className={`text-xs font-bold truncate ${t.heading}`}>{p.name}</p>
                                <p className={`text-[11px] truncate ${t.muted}`}>
                                  {p.baseCity || p.baseState} · {p.contacts?.phone}
                                </p>
                              </div>
                              <span className={`text-xs font-bold tabular-nums shrink-0 ${t.body}`}>
                                {p.contactClicks || 0} calls
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  </div>

                  {/* Recent Listings Queue */}
                  <section className={`${t.panel} overflow-hidden`}>
                    <div className="flex items-center justify-between px-4 sm:px-5 py-3 border-b border-slate-100">
                      <h2 className={`text-xs font-bold uppercase tracking-wider ${t.muted}`}>
                        Recent Listings
                      </h2>
                      <button
                        type="button"
                        onClick={() => selectTab('listings')}
                        className="text-xs font-bold text-brand-600 hover:underline cursor-pointer"
                      >
                        Manage listings
                      </button>
                    </div>
                    <div className={`divide-y ${t.divide}`}>
                      {overview.queues.recentListings.map((l) => (
                        <div key={l._id} className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className={`text-xs font-bold truncate ${t.heading}`}>{l.title}</p>
                            <p className={`text-[11px] truncate ${t.muted}`}>
                              {formatPrice(l.price, l.priceType)} · {l.seller?.name || 'Seller'} ·{' '}
                              {l.location?.city || l.location?.state || 'Nigeria'}
                            </p>
                          </div>
                          <span className={`text-[11px] font-semibold capitalize shrink-0 ${t.muted}`}>
                            {l.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                </>
              ) : null}
            </div>
          )}

          {/* ================= LOGISTICS CMS TAB ================= */}
          {activeTab === 'logistics' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className={`text-lg sm:text-xl font-black tracking-tight ${t.heading}`}>
                    Logistics Directory
                  </h1>
                  <p className={`text-xs mt-0.5 ${t.muted}`}>
                    Add, update, or pause delivery agents anytime. Changes go live immediately.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSettingsOpen((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold cursor-pointer ${t.btnSecondary}`}
                  >
                    <Settings className="w-3.5 h-3.5" />
                    <span>Settings</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingPartner(null);
                      setPartnerModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold cursor-pointer"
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
                  className={`${t.panel} p-4 sm:p-5 space-y-3`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                    <h2 className={`text-xs font-bold uppercase tracking-wider ${t.muted}`}>
                      Global Logistics Settings
                    </h2>
                    <label className={`inline-flex items-center gap-2 text-xs font-bold cursor-pointer ${t.heading}`}>
                      <input
                        type="checkbox"
                        checked={Boolean(logisticsSettings.enabled)}
                        onChange={(e) =>
                          setLogisticsSettings((prev) => ({ ...prev, enabled: e.target.checked }))
                        }
                        className="rounded border-slate-300 text-brand-600"
                      />
                      <span>Feature Enabled</span>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={`block text-xs font-bold mb-1 ${t.body}`}>Public Headline</label>
                      <input
                        type="text"
                        value={logisticsSettings.headline || ''}
                        onChange={(e) =>
                          setLogisticsSettings((prev) => ({ ...prev, headline: e.target.value }))
                        }
                        className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${t.input}`}
                      />
                    </div>
                    <div>
                      <label className={`block text-xs font-bold mb-1 ${t.body}`}>
                        Partner Onboarding Contact (Optional)
                      </label>
                      <input
                        type="text"
                        value={logisticsSettings.onboardingContact || ''}
                        onChange={(e) =>
                          setLogisticsSettings((prev) => ({ ...prev, onboardingContact: e.target.value }))
                        }
                        placeholder="e.g. Call 0803... to partner with oBuy"
                        className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${t.input}`}
                      />
                    </div>
                  </div>

                  <div>
                    <label className={`block text-xs font-bold mb-1 ${t.body}`}>Public Subheadline</label>
                    <input
                      type="text"
                      value={logisticsSettings.subheadline || ''}
                      onChange={(e) =>
                        setLogisticsSettings((prev) => ({ ...prev, subheadline: e.target.value }))
                      }
                      className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${t.input}`}
                    />
                  </div>

                  <div>
                    <label className={`block text-xs font-bold mb-1 ${t.body}`}>Safety Notice Copy</label>
                    <textarea
                      rows={2}
                      value={logisticsSettings.safetyNotice || ''}
                      onChange={(e) =>
                        setLogisticsSettings((prev) => ({ ...prev, safetyNotice: e.target.value }))
                      }
                      className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${t.input}`}
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={savingSettings}
                      className="px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                    >
                      {savingSettings ? 'Saving...' : 'Save Settings'}
                    </button>
                  </div>
                </form>
              )}

              {/* Filter Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={partnerSearch}
                    onChange={(e) => setPartnerSearch(e.target.value)}
                    placeholder="Search agent, phone, city..."
                    className={`w-full pl-8 pr-3 py-2 rounded-xl border text-xs focus:outline-none ${t.input}`}
                  />
                </div>
                <select
                  value={partnerStateFilter}
                  onChange={(e) => setPartnerStateFilter(e.target.value)}
                  className={`px-3 py-2 rounded-xl border text-xs font-medium focus:outline-none ${t.input}`}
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
                  className={`px-3 py-2 rounded-xl border text-xs font-medium focus:outline-none ${t.input}`}
                >
                  <option value="all">All Scopes</option>
                  <option value="local">Local Only</option>
                  <option value="interstate">Inter-State Travel</option>
                  <option value="both">Local & Inter-State</option>
                </select>
              </div>

              {/* Partners List Panel */}
              {loadingPartners ? (
                <div className={`${t.panel} py-12 flex justify-center`}>
                  <Loader2 className="w-5 h-5 text-brand-600 animate-spin" />
                </div>
              ) : partners.length === 0 ? (
                <div className={`${t.panel} py-10 px-6 text-center space-y-2.5`}>
                  <Truck className={`w-7 h-7 mx-auto ${t.muted}`} />
                  <p className={`text-sm font-bold ${t.heading}`}>No logistics agents yet</p>
                  <p className={`text-xs max-w-sm mx-auto ${t.muted}`}>
                    Add vetted local riders and inter-state delivery contacts so buyers and sellers can call them directly.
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
                    <span>Add First Agent</span>
                  </button>
                </div>
              ) : (
                <div className={`${t.panel} overflow-hidden divide-y ${t.divide}`}>
                  {partners.map((p) => (
                    <div key={p._id} className="px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 overflow-hidden ${t.subtleBg} ${t.border}`}>
                          {p.avatar ? (
                            <img src={resolveMediaUrl(p.avatar)} alt="" className="w-full h-full object-cover" />
                          ) : (
                            <Truck className="w-4 h-4 text-brand-600" />
                          )}
                        </div>
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className={`text-sm font-bold truncate ${t.heading}`}>{p.name}</h3>
                            <span
                              className={`text-[11px] font-bold ${
                                p.isActive ? 'text-emerald-600' : 'text-amber-600'
                              }`}
                            >
                              {p.isActive ? 'Active' : 'Paused'}
                            </span>
                            {p.isFeatured && (
                              <span className="text-[11px] font-bold text-brand-600">· Featured</span>
                            )}
                          </div>
                          <p className={`text-xs font-semibold flex items-center gap-1 ${t.body}`}>
                            <Phone className="w-3 h-3 text-brand-600" />
                            <span>{p.contacts?.phone}</span>
                            <span className={t.muted}>· {p.contactClicks || 0} calls</span>
                          </p>
                          <p className={`text-[11px] ${t.muted}`}>
                            {[p.baseCity, p.baseState].filter(Boolean).join(', ')} · {p.serviceScope}
                            {p.nationwide ? ' · Nationwide' : ''}
                          </p>
                          {p.travelStates?.length > 0 && (
                            <p className={`text-[11px] ${t.muted}`}>
                              Travels to: {p.travelStates.join(', ')}
                            </p>
                          )}
                          {p.internalNotes && (
                            <p className={`text-[11px] flex items-center gap-1 pt-0.5 ${t.muted}`}>
                              <Lock className="w-3 h-3 text-amber-600 shrink-0" />
                              <span className="truncate">{p.internalNotes}</span>
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPartner(p);
                            setPartnerModalOpen(true);
                          }}
                          className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${t.btnSecondary}`}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleTogglePartner(p)}
                          className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${t.btnSecondary}`}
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
                          className="p-2 rounded-xl text-rose-600 hover:bg-rose-50 cursor-pointer"
                          title="Delete partner"
                          aria-label="Delete partner"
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

          {/* ================= SAFETY REPORTS TAB ================= */}
          {activeTab === 'reports' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className={`text-lg sm:text-xl font-black tracking-tight ${t.heading}`}>
                    Safety Reports
                  </h1>
                  <p className={`text-xs mt-0.5 ${t.muted}`}>
                    Review reports and pause listings or suspend accounts directly.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {['pending', 'investigating', 'resolved', 'dismissed', 'all'].map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setReportStatusFilter(st)}
                      className={`px-3 py-1.5 rounded-full text-xs font-bold capitalize border cursor-pointer ${
                        reportStatusFilter === st ? t.chipActive : t.chipIdle
                      }`}
                    >
                      {st}
                      {st !== 'all' && reportCounts[st] > 0 ? ` (${reportCounts[st]})` : ''}
                    </button>
                  ))}
                </div>
              </div>

              {loadingReports ? (
                <div className={`${t.panel} py-12 flex justify-center`}>
                  <Loader2 className="w-5 h-5 text-brand-600 animate-spin" />
                </div>
              ) : reports.length === 0 ? (
                <p className={`${t.panel} py-10 px-6 text-center text-xs ${t.muted}`}>
                  No {reportStatusFilter === 'all' ? '' : reportStatusFilter} safety reports found.
                </p>
              ) : (
                <div className={`${t.panel} overflow-hidden divide-y ${t.divide}`}>
                  {reports.map((r) => (
                    <div
                      key={r._id}
                      className="px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                          <span className="text-rose-600 uppercase">{r.reason.replace('-', ' ')}</span>
                          <span className={t.muted}>· {r.targetType}</span>
                          <span className={`capitalize ${t.muted}`}>· {r.status}</span>
                        </div>
                        <p className={`text-sm font-bold truncate ${t.heading}`}>
                          {r.targetType === 'listing'
                            ? r.targetId?.title || 'Deleted listing'
                            : r.targetId?.name || r.targetId?.email || 'Deleted user'}
                        </p>
                        {r.details && <p className={`text-xs line-clamp-2 ${t.body}`}>{r.details}</p>}
                        <p className={`text-[11px] ${t.muted}`}>
                          By {r.reporter?.name || 'Member'} ({r.reporter?.email || '-'}) ·{' '}
                          {formatDateShort(r.createdAt)}
                          {r.actionTaken && r.actionTaken !== 'none' ? ` · Action: ${r.actionTaken}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {r.targetType === 'listing' && r.targetId?._id && (
                          <Link
                            to={`/listing/${r.targetId._id}`}
                            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold ${t.btnSecondary}`}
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
                          className="px-3.5 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold cursor-pointer"
                        >
                          Review
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ================= LISTINGS TAB ================= */}
          {activeTab === 'listings' && (
            <div className="space-y-4">
              <div>
                <h1 className={`text-lg sm:text-xl font-black tracking-tight ${t.heading}`}>
                  Listings ({listingsTotal})
                </h1>
                <p className={`text-xs mt-0.5 ${t.muted}`}>
                  Search, inspect, edit, pause, activate, or delete any listing across all statuses.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={listingSearch}
                    onChange={(e) => setListingSearch(e.target.value)}
                    placeholder="Search title, category, seller..."
                    className={`w-full pl-8 pr-3 py-2 rounded-xl border text-xs focus:outline-none ${t.input}`}
                  />
                </div>
                <select
                  value={listingStatusFilter}
                  onChange={(e) => setListingStatusFilter(e.target.value)}
                  className={`px-3 py-2 rounded-xl border text-xs font-medium focus:outline-none ${t.input}`}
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
                  className={`px-3 py-2 rounded-xl border text-xs font-medium focus:outline-none ${t.input}`}
                >
                  <option value="all">All Modes</option>
                  <option value="second-hand">Second-Hand</option>
                  <option value="new">Brand-New</option>
                  <option value="service">Services</option>
                </select>
              </div>

              {loadingListings ? (
                <div className={`${t.panel} py-12 flex justify-center`}>
                  <Loader2 className="w-5 h-5 text-brand-600 animate-spin" />
                </div>
              ) : listings.length === 0 ? (
                <p className={`${t.panel} py-10 px-6 text-center text-xs ${t.muted}`}>
                  No listings match these filters.
                </p>
              ) : (
                <div className={`${t.panel} overflow-hidden divide-y ${t.divide}`}>
                  {listings.map((l) => (
                    <div
                      key={l._id}
                      className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-11 h-11 rounded-xl border overflow-hidden shrink-0 ${t.subtleBg} ${t.border}`}>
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
                          <div className="flex flex-wrap items-center gap-2">
                            <p className={`text-xs sm:text-sm font-bold truncate ${t.heading}`}>{l.title}</p>
                            <span
                              className={`text-[11px] font-bold capitalize ${
                                l.status === 'active'
                                  ? 'text-emerald-600'
                                  : l.status === 'inactive'
                                    ? 'text-amber-600'
                                    : t.muted
                              }`}
                            >
                              {l.status}
                            </span>
                          </div>
                          <p className={`text-[11px] truncate ${t.muted}`}>
                            {formatPrice(l.price, l.priceType)} · {l.mode} ·{' '}
                            {l.location?.city || l.location?.state || 'Nigeria'} ·{' '}
                            {l.seller?.name || 'Unknown'}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <Link
                          to={`/listing/${l._id}`}
                          className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold ${t.btnSecondary}`}
                        >
                          Open
                        </Link>
                        <Link
                          to={`/edit/${l._id}`}
                          className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold ${t.btnSecondary}`}
                        >
                          Edit
                        </Link>
                        {l.status === 'active' ? (
                          <button
                            type="button"
                            onClick={() => handleListingStatusChange(l, 'inactive')}
                            className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer ${t.btnSecondary}`}
                          >
                            Pause
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleListingStatusChange(l, 'active')}
                            className="px-2.5 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-bold cursor-pointer"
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

          {/* ================= USERS TAB ================= */}
          {activeTab === 'users' && (
            <div className="space-y-4">
              <div>
                <h1 className={`text-lg sm:text-xl font-black tracking-tight ${t.heading}`}>
                  Users ({usersTotal})
                </h1>
                <p className={`text-xs mt-0.5 ${t.muted}`}>
                  Verify sellers, suspend accounts immediately, or hand over admin roles.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Search name, email, phone, city..."
                    className={`w-full pl-8 pr-3 py-2 rounded-xl border text-xs focus:outline-none ${t.input}`}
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
                      className={`px-3 py-1.5 rounded-full text-xs font-bold border cursor-pointer ${
                        userFilter === f.id ? t.chipActive : t.chipIdle
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {loadingUsers ? (
                <div className={`${t.panel} py-12 flex justify-center`}>
                  <Loader2 className="w-5 h-5 text-brand-600 animate-spin" />
                </div>
              ) : usersList.length === 0 ? (
                <p className={`${t.panel} py-10 px-6 text-center text-xs ${t.muted}`}>
                  No users match these filters.
                </p>
              ) : (
                <div className={`${t.panel} overflow-hidden divide-y ${t.divide}`}>
                  {usersList.map((u) => {
                    const isSelf = String(u._id) === String(user._id || user.id);
                    return (
                      <div
                        key={u._id}
                        className="px-4 sm:px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className={`text-sm font-bold truncate ${t.heading}`}>{u.name}</p>
                            {u.isVerified && (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            )}
                            <span className={`text-[11px] font-semibold capitalize ${t.muted}`}>
                              {u.role || 'user'}
                            </span>
                            {u.isSuspended && (
                              <span className="text-[11px] font-bold text-rose-600">· Suspended</span>
                            )}
                          </div>
                          <p className={`text-xs truncate ${t.body}`}>{u.email}</p>
                          <p className={`text-[11px] ${t.muted}`}>
                            {u.stats?.activeListings || 0} active / {u.stats?.totalListings || 0} listings ·{' '}
                            {u.stats?.reportsAgainst || 0} reports · Joined {formatDateShort(u.createdAt)}
                          </p>
                          {u.isSuspended && u.suspendedReason && (
                            <p className="text-[11px] font-semibold text-rose-600">
                              Reason: {u.suspendedReason}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleUserVerify(u)}
                            className={`px-3 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer ${t.btnSecondary}`}
                          >
                            {u.isVerified ? 'Unverify' : 'Verify'}
                          </button>

                          {!isSelf && (
                            <>
                              <select
                                value={u.role || 'user'}
                                onChange={(e) => handleRoleChange(u, e.target.value)}
                                aria-label={`Change role for ${u.name}`}
                                className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold focus:outline-none ${t.input}`}
                              >
                                <option value="user">User</option>
                                <option value="moderator">Moderator</option>
                                <option value="admin">Admin</option>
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
                                    ? 'bg-brand-600 hover:bg-brand-700 text-white'
                                    : 'text-rose-600 border border-rose-200 hover:bg-rose-50'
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
                  <h1 className={`text-lg sm:text-xl font-black tracking-tight ${t.heading}`}>
                    Audit Log
                  </h1>
                  <p className={`text-xs mt-0.5 ${t.muted}`}>
                    Every logistics update, moderation action, and account change.
                  </p>
                </div>
                <select
                  value={auditTypeFilter}
                  onChange={(e) => setAuditTypeFilter(e.target.value)}
                  className={`px-3 py-2 rounded-xl border text-xs font-medium focus:outline-none ${t.input}`}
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
                <div className={`${t.panel} py-12 flex justify-center`}>
                  <Loader2 className="w-5 h-5 text-brand-600 animate-spin" />
                </div>
              ) : auditLogs.length === 0 ? (
                <p className={`${t.panel} py-10 px-6 text-center text-xs ${t.muted}`}>
                  No audit entries recorded yet.
                </p>
              ) : (
                <div className={`${t.panel} overflow-hidden divide-y ${t.divide}`}>
                  {auditLogs.map((log) => (
                    <div
                      key={log._id}
                      className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <p className={`text-xs font-bold ${t.heading}`}>{log.summary}</p>
                        <p className={`text-[11px] ${t.muted}`}>
                          {log.actor?.name || log.actor?.email || 'Admin'} · {log.action}
                        </p>
                      </div>
                      <span className={`text-[11px] shrink-0 ${t.muted}`}>
                        {formatDateShort(log.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {activeTab === 'broadcasts' && <BroadcastPanel />}
        </main>
      </div>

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
            <div className="pb-3 border-b border-slate-100 space-y-1 text-xs">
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
                    className="py-2 px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-bold cursor-pointer"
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
                    ? 'bg-brand-600 hover:bg-brand-700'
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
        onClose={closeConfirm}
        onConfirm={confirmState.onConfirm}
        title={confirmState.title}
        message={confirmState.message}
        confirmText={confirmState.confirmText}
        variant={confirmState.variant}
        icon={AlertTriangle}
        loading={confirmBusy}
      />
    </div>
    </PullToRefresh>
  );
}
