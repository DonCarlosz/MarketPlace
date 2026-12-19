import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, Link, useSearchParams } from 'react-router-dom';
import API, { resolveMediaUrl, optimizeImageUrl } from '../services/api';
import {
 listingDetailCache,
 marketListingsCache,
 landingRouteCache,
 profileRouteCache,
} from '../utils/routeCache';
import { useAuth } from '../context/AuthContext';
import { useFavorites } from '../context/FavoritesContext';
import { useToast } from '../context/ToastContext';
import { formatPrice } from '../utils/format';
import { applyListingSeo, buildListingShareText, buildListingShareUrl } from '../utils/seo';
import SafetyBanner from '../components/SafetyBanner';
import ListingCard from '../components/ListingCard';
import PhotoLightbox from '../components/PhotoLightbox';
import ResponsiveSheet from '../components/ResponsiveSheet';
import PullToRefresh from '../components/PullToRefresh';
import { hapticTap } from '../utils/haptics';
import MarkSoldSheet from '../components/MarkSoldSheet';
import LogisticsMatchSheet from '../components/logistics/LogisticsMatchSheet';
import SafetyLangToggle from '../components/SafetyLangToggle';
import useSafetyLang from '../hooks/useSafetyLang';
import { safetyCopy, safetyTipsFor } from '../utils/safetyCopy';
import { categoryLabel, getSpecKeysForCategory, getSpecLabel, isPhysicalMode } from '../shared/taxonomy';
import { formatPlace } from '../shared/nigeria';
import { buildWhatsAppShareUrl, shareOrDownloadStatusCard, listingShareUrl } from '../utils/shareCard';
import {
 MapPin,
 Clock,
 MessageCircle,
 Flag,
 Share2,
 ChevronLeft,
 Eye,
 CheckCircle2,
 Sparkles,
 RefreshCw,
 Wrench,
 Heart,
 Tag,
 ZoomIn,
 Star,
 ThumbsUp,
 Shield,
 Send,
 ExternalLink,
 AlertTriangle,
 CheckCircle,
 Edit3,
 Download,
 Link2,
 Loader2,
 Layers,
 Truck,
} from 'lucide-react';

export default function ListingDetailPage() {
 const { id } = useParams();
 const navigate = useNavigate();
 const { user, openAuthModal } = useAuth();
 const { isFavorite, toggleFavorite } = useFavorites();
 const { showToast } = useToast();

 const cachedItem = id ? listingDetailCache.get(id) : null;
 const currentUserId = (user?._id || user?.id)?.toString();

 // Synchronous initialization prevents full-page flash when revisiting a listing
 const [listing, setListing] = useState(() => cachedItem?.listing || null);
 const [relatedListings, setRelatedListings] = useState(() => cachedItem?.related || []);
 const [sellerStats, setSellerStats] = useState(() => cachedItem?.sellerStats || null);
 // Other active items from the same Bulk post (the seller's "drop")
 const [batchItems, setBatchItems] = useState(() => cachedItem?.batchItems || []);
 const [loading, setLoading] = useState(() => !cachedItem);
 const [unavailableReason, setUnavailableReason] = useState(null); // 'unavailable' | 'not-found' | null

 const sellerId = (listing?.seller?._id || listing?.seller?.id || listing?.seller)?.toString();
 const isOwnListing = Boolean(currentUserId && sellerId && currentUserId === sellerId);
 const [selectedImageIndex, setSelectedImageIndex] = useState(0);

 // Zoom / Fullscreen lightbox modal
 const [lightboxOpen, setLightboxOpen] = useState(false);

 // Make an Offer modal
 const [offerModalOpen, setOfferModalOpen] = useState(false);
 const [offerAmount, setOfferAmount] = useState('');
 const [offerNote, setOfferNote] = useState('');
 const [offerSubmitting, setOfferSubmitting] = useState(false);
 const [offerSuccess, setOfferSuccess] = useState(false);

 // Report modal
 const [reportModalOpen, setReportModalOpen] = useState(false);
 const [reportReason, setReportReason] = useState('spam');
 const [reportDetails, setReportDetails] = useState('');
 const [reportSubmitting, setReportSubmitting] = useState(false);
 const [reportSuccess, setReportSuccess] = useState(false);
 const [shareFeedback, setShareFeedback] = useState(false);
 const [statusUpdating, setStatusUpdating] = useState(false);
 const [safetyTipsOpen, setSafetyTipsOpen] = useState(false);
 const [shareSheetOpen, setShareSheetOpen] = useState(false);
 const [cardBusy, setCardBusy] = useState(false);
 const [markSoldOpen, setMarkSoldOpen] = useState(false);
 const [logisticsSheetOpen, setLogisticsSheetOpen] = useState(false);
 const [logisticsMeta, setLogisticsMeta] = useState(null);
 const [safetyLang] = useSafetyLang();
 const sc = safetyCopy(safetyLang);
 const [searchParams, setSearchParams] = useSearchParams();

 const offerRedirectTimerRef = useRef(null);
 const reportTimerRef = useRef(null);
 const shareTimerRef = useRef(null);

 useEffect(() => {
 return () => {
 if (offerRedirectTimerRef.current) clearTimeout(offerRedirectTimerRef.current);
 if (reportTimerRef.current) clearTimeout(reportTimerRef.current);
 if (shareTimerRef.current) clearTimeout(shareTimerRef.current);
 };
 }, []);

 // Fetch matched trusted logistics count for physical goods (independent of seller toggles)
 useEffect(() => {
 if (!listing?._id || !isPhysicalMode(listing.mode)) {
 setLogisticsMeta(null);
 return;
 }
 let cancelled = false;
 API.get('/logistics/match', {
 params: {
 pickupState: listing.state || listing.location?.state || '',
 pickupLga: listing.lga || listing.location?.lga || '',
 pickupCity: listing.location?.city || '',
 limit: 1,
 },
 })
 .then((res) => {
 if (cancelled) return;
 if (res.data?.success) {
 setLogisticsMeta({
 enabled: res.data.enabled !== false,
 matchedCount: res.data.total || 0,
 totalGlobal: res.data.totalActiveGlobal || 0,
 });
 }
 })
 .catch(() => {});
 return () => {
 cancelled = true;
 };
 }, [listing?._id, listing?.mode, listing?.state, listing?.lga, listing?.location?.state, listing?.location?.lga, listing?.location?.city]);

 // Deep link from chat "Report an issue": /listing/:id?report=1 opens the report sheet once
 useEffect(() => {
 if (searchParams.get('report') !== '1') return;
 setReportModalOpen(true);
 const next = new URLSearchParams(searchParams);
 next.delete('report');
 setSearchParams(next, { replace: true });
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [searchParams]);

 const handleToggleOwnStatus = async () => {
 if (!listing?._id) return;
 // Goods: ask who bought it (enables the buyer review). Services keep the one-tap "Completed".
 if (listing.status === 'active' && isPhysicalMode(listing.mode)) {
 setMarkSoldOpen(true);
 return;
 }
 const nextStatus =
 listing.status === 'active'
 ? listing.mode === 'service'
 ? 'completed'
 : 'sold'
 : 'active';
 setStatusUpdating(true);
 try {
 const res = await API.patch(`/listings/${listing._id}/status`, { status: nextStatus });
 if (res.data?.success) {
 setListing((prev) => (prev ? { ...prev, status: nextStatus } : prev));
 listingDetailCache.delete(listing._id);
 marketListingsCache.clear();
 landingRouteCache.clear();
 profileRouteCache.clear();
 }
 } catch (err) {
 showToast(err.response?.data?.message || 'Could not update listing status.', 'error');
 } finally {
 setStatusUpdating(false);
 }
 };

 const handleShareListing = () => {
 hapticTap();
 if (!listing?._id) return;
 setShareSheetOpen(true);
 };

 const handleShareWhatsApp = () => {
 if (!listing?._id) return;
 window.open(buildWhatsAppShareUrl(listing), '_blank', 'noopener,noreferrer');
 setShareSheetOpen(false);
 };

 const handleStatusCard = async () => {
 if (!listing?._id || cardBusy) return;
 setCardBusy(true);
 try {
 const result = await shareOrDownloadStatusCard(listing);
 if (result === 'downloaded') showToast('Status card saved. Post it on your WhatsApp Status.', 'success');
 if (result !== 'cancelled') setShareSheetOpen(false);
 } catch {
 showToast('Could not create the Status card. Please try again.', 'error');
 } finally {
 setCardBusy(false);
 }
 };

 const handleCopyLink = async () => {
 if (!listing?._id) return;
 const text = `${buildListingShareText(listing)}\n${listingShareUrl(listing)}`;
 try {
 await navigator.clipboard.writeText(text);
 setShareFeedback(true);
 showToast('Link copied.', 'success');
 if (shareTimerRef.current) clearTimeout(shareTimerRef.current);
 shareTimerRef.current = setTimeout(() => setShareFeedback(false), 2000);
 setShareSheetOpen(false);
 } catch {
 showToast('Could not copy the link.', 'error');
 }
 };

 const handleMoreApps = async () => {
 if (!listing?._id || !navigator.share) return;
 try {
 await navigator.share({
 title: listing?.title || 'oBuy Listing',
 text: buildListingShareText(listing),
 url: buildListingShareUrl(listing),
 });
 setShareSheetOpen(false);
 } catch {
 // Dismissed
 }
 };

 // SEO: per-listing title, description, canonical & Product JSON-LD (restored on leave)
 useEffect(() => {
 if (!listing?._id) return undefined;
 return applyListingSeo(listing);
 }, [listing]);

 useEffect(() => {
 setSelectedImageIndex(0);
 setLightboxOpen(false);
 setUnavailableReason(null);

 const cached = id ? listingDetailCache.get(id) : null;
 const isFreshHit = id ? listingDetailCache.isFresh(id, 45000) : false;

 if (cached) {
 setListing(cached.listing);
 setRelatedListings(cached.related || []);
 setSellerStats(cached.sellerStats || null);
 setBatchItems(cached.batchItems || []);
 setLoading(false);
 if (isFreshHit) {
 return undefined;
 }
 } else {
 setListing(null);
 setBatchItems([]);
 setLoading(true);
 }

 let cancelled = false;
 const fetchListing = async () => {
 try {
 const res = await API.get(`/listings/${id}`);
 if (!cancelled && res.data?.success) {
 const fetchedListing = res.data.listing;
 const fetchedStats = res.data.sellerStats || null;
 const fetchedBatch = Array.isArray(res.data.batchItems) ? res.data.batchItems : [];
 setListing(fetchedListing);
 setSellerStats(fetchedStats);
 setBatchItems(fetchedBatch);
 setUnavailableReason(null);

 // Use backend-bundled relatedListings (single round-trip! Eliminates 3s sequential waterfall)
 let related = Array.isArray(res.data.relatedListings) ? res.data.relatedListings : null;
 if (related === null) {
 related = [];
 try {
 const relatedRes = await API.get('/listings', {
 params: {
 mode: fetchedListing.mode,
 category: fetchedListing.category,
 limit: 8,
 },
 });
 if (!cancelled && relatedRes.data?.success) {
 related = (relatedRes.data.listings || []).filter(
 (item) => item._id !== fetchedListing._id
 );
 }
 } catch {
 // Ignore related fetch failure
 }
 }

 if (!cancelled) {
 setRelatedListings(related);
 listingDetailCache.set(id, { listing: fetchedListing, related, sellerStats: fetchedStats, batchItems: fetchedBatch });
 }
 }
 } catch (err) {
 if (!cancelled) {
 const status = err?.response?.status;
 const code = err?.response?.data?.code;
 if (status === 404) {
 listingDetailCache.delete(id);
 setListing(null);
 setUnavailableReason(code === 'listing_unavailable' ? 'unavailable' : 'not-found');
 }
 console.error('Error loading listing detail:', err);
 }
 } finally {
 if (!cancelled) setLoading(false);
 }
 };

 if (id) fetchListing();
 return () => {
 cancelled = true;
 };
 }, [id]);

 const handlePullRefresh = async () => {
 if (!id) return;
 try {
 const res = await API.get(`/listings/${id}`, {
 params: { fresh: '1', _t: Date.now() },
 skipDedupe: true,
 });
 if (res.data?.success) {
 const fetchedListing = res.data.listing;
 const fetchedStats = res.data.sellerStats || null;
 const fetchedBatch = Array.isArray(res.data.batchItems) ? res.data.batchItems : [];
 const related = Array.isArray(res.data.relatedListings) ? res.data.relatedListings : relatedListings;
 setListing(fetchedListing);
 setSellerStats(fetchedStats);
 setBatchItems(fetchedBatch);
 setRelatedListings(related);
 setUnavailableReason(null);
 listingDetailCache.set(id, {
 listing: fetchedListing,
 related,
 sellerStats: fetchedStats,
 batchItems: fetchedBatch,
 });
 }
 } catch (err) {
 const status = err?.response?.status;
 const code = err?.response?.data?.code;
 if (status === 404) {
 listingDetailCache.delete(id);
 setListing(null);
 setUnavailableReason(code === 'listing_unavailable' ? 'unavailable' : 'not-found');
 return;
 }
 throw err;
 }
 };

 const handleStartChat = () => {
 if (!user) {
 openAuthModal('login');
 return;
 }

 const currentUserId = (user?._id || user?.id)?.toString();
 const sellerId = (listing?.seller?._id || listing?.seller?.id || listing?.seller)?.toString();

 if (currentUserId && sellerId && currentUserId === sellerId) {
 showToast('You cannot start a conversation with yourself on your own listing.', 'info');
 return;
 }

 // Open a local draft thread first so no conversation or message request is created until a message is sent
 navigate(`/messages?composeListing=${listing._id}`, {
 state: { composeListing: listing },
 });
 };

 const handleOpenOfferModal = () => {
 if (!user) {
 openAuthModal('login');
 return;
 }

 const currentUserId = (user?._id || user?.id)?.toString();
 const sellerId = (listing?.seller?._id || listing?.seller?.id || listing?.seller)?.toString();

 if (currentUserId && sellerId && currentUserId === sellerId) {
 showToast('You cannot make an offer on your own listing.', 'info');
 return;
 }

 // Default offer suggestion: 10% below asking price
 const suggested = Math.round(Number(listing.price || 0) * 0.9);
 setOfferAmount(suggested > 0 ? suggested.toString() : '');
 setOfferModalOpen(true);
 };

 const handleSubmitOffer = async (e) => {
 e.preventDefault();
 if (!offerAmount || Number(offerAmount) <= 0) return;
 if (isOwnListing) {
 showToast('You cannot make an offer or message yourself on your own listing.', 'info');
 setOfferModalOpen(false);
 return;
 }

 setOfferSubmitting(true);
 try {
 // 1. Ensure conversation exists
 const convRes = await API.post('/chat/conversations', { listingId: listing._id });
 const conversationId = convRes.data?.conversation?._id;

 if (conversationId) {
 // 2. Dispatch structured offer message
 const messageText = `🤝 Price Offer: I would like to offer ₦${Number(offerAmount).toLocaleString()}${
 offerNote ? ` ("${offerNote.trim()}")` : ''
 } for "${listing.title}". Let me know if that works for you!`;

 await API.post(`/chat/conversations/${conversationId}/messages`, {
 messageType: 'offer',
 offer: {
 amount: Number(offerAmount),
 note: offerNote.trim(),
 },
 content: messageText,
 });

 setOfferSuccess(true);
 if (offerRedirectTimerRef.current) clearTimeout(offerRedirectTimerRef.current);
 offerRedirectTimerRef.current = setTimeout(() => {
 setOfferModalOpen(false);
 setOfferSuccess(false);
 navigate(`/messages?conversationId=${conversationId}`);
 }, 1200);
 }
 } catch (err) {
 showToast(err.response?.data?.message || 'Failed to submit offer. Please try again.', 'error');
 } finally {
 setOfferSubmitting(false);
 }
 };

 const handleReportSubmit = async (e) => {
 e.preventDefault();
 if (reportSubmitting) return;
 if (!user) {
 openAuthModal('login');
 return;
 }

 setReportSubmitting(true);
 try {
 await API.post('/reports', {
 targetType: 'listing',
 targetId: listing._id,
 reason: reportReason,
 details: reportDetails,
 });
 setReportSuccess(true);
 if (reportTimerRef.current) clearTimeout(reportTimerRef.current);
 reportTimerRef.current = setTimeout(() => {
 setReportModalOpen(false);
 setReportSuccess(false);
 setReportDetails('');
 }, 2000);
 } catch (err) {
 showToast(err.response?.data?.message || 'Failed to submit report.', 'error');
 } finally {
 setReportSubmitting(false);
 }
 };

 if (loading) {
 return (
 <div className="min-h-screen bg-slate-50 flex items-center justify-center">
 <div className="w-8 h-8 border-4 border-brand-600 border-t-transparent rounded-full animate-spin"></div>
 </div>
 );
 }

 if (!listing) {
 const isUnavailable = unavailableReason === 'unavailable';
 return (
 <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4 text-center">
 <h2 className="text-xl font-bold text-slate-800">
 {isUnavailable ? 'Listing Unavailable' : 'Listing Not Found'}
 </h2>
 <p className="text-sm text-slate-500 mt-1 mb-4 max-w-sm">
 {isUnavailable
 ? 'This listing has expired or is currently paused by the seller and is no longer visible on the marketplace.'
 : 'This listing may have been sold or removed.'}
 </p>
 <Link to="/market" className="px-5 py-2.5 bg-brand-600 text-white text-xs font-bold rounded-xl ">
 Back to Browse Market
 </Link>
 </div>
 );
 }

 const images =
 listing.images?.length > 0
 ? listing.images.map((img) =>
 resolveMediaUrl(
 img.url,
 'https://images.unsplash.com/photo-1584438784894-089d6a62b8fa?auto=format&fit=crop&w=1000&q=80'
 )
 )
 : ['https://images.unsplash.com/photo-1584438784894-089d6a62b8fa?auto=format&fit=crop&w=1000&q=80'];

 const batchCount = listing.bulkBatchId ? batchItems.length + 1 : 0;

 const specificEntries =
 listing.itemSpecifics && typeof listing.itemSpecifics === 'object'
 ? Object.entries(listing.itemSpecifics).filter(([, v]) => v && String(v).trim() !== '')
 : [];

 // Up to 6 compact spec pills for goods, in the category's own order
 const PILL_FORMAT = {
 ram: (v) => `${v} RAM`,
 batteryHealth: (v) => `Battery ${v}`,
 bedrooms: (v) => `${v} bed`,
 bathrooms: (v) => `${v} bath`,
 mileage: (v) => v,
 year: (v) => v,
 };
 const PILL_SKIP = new Set(['model', 'color', 'material', 'compatibleWith', 'author', 'quantity', 'processor', 'screenSize']);
 const specPills =
 listing.mode !== 'service'
 ? getSpecKeysForCategory(listing.mode, listing.category)
 .filter((k) => !PILL_SKIP.has(k) && listing.itemSpecifics?.[k] && String(listing.itemSpecifics[k]).trim())
 .slice(0, 6)
 .map((k) => ({ key: k, text: (PILL_FORMAT[k] || ((v) => v))(String(listing.itemSpecifics[k]).trim()) }))
 : [];
 const displayCategory = categoryLabel(listing.mode, listing.category);
 const placeText =
 formatPlace({
 city: listing.location?.city,
 neighborhood: listing.location?.neighborhood,
 lga: listing.lga,
 state: listing.state,
 }) || 'Nigeria';

 const discountChips = [
 { label: '-5%', val: Math.round(Number(listing.price || 0) * 0.95) },
 { label: '-10%', val: Math.round(Number(listing.price || 0) * 0.9) },
 { label: '-15%', val: Math.round(Number(listing.price || 0) * 0.85) },
 ];

 return (
 <PullToRefresh
 onRefresh={handlePullRefresh}
 disabled={
 lightboxOpen ||
 offerModalOpen ||
 reportModalOpen ||
 shareSheetOpen ||
 markSoldOpen ||
 logisticsSheetOpen
 }
 >
 <div className="min-h-screen bg-slate-50 pb-20">
 <SafetyBanner />

 <div className="max-w-7xl mx-auto sm:px-6 lg:px-8 lg:py-6">
 {/* Breadcrumb Navigation */}
 <div className="flex items-center justify-between px-4 py-2.5 bg-white border-b border-slate-200 lg:bg-transparent lg:border-0 lg:px-0 lg:py-0 lg:mb-4 flex-wrap gap-2 text-xs text-slate-500">
 <div className="flex items-center gap-1.5 flex-wrap min-w-0">
 <Link to="/market" className="hover:text-brand-600 font-semibold transition">
 Market
 </Link>
 <span>/</span>
 <span className="font-semibold text-slate-700">{displayCategory}</span>
 <span className="hidden sm:inline">/</span>
 <span className="hidden sm:inline text-slate-400 line-clamp-1 max-w-xs">{listing.title}</span>
 </div>

 <Link
 to="/market"
 className="inline-flex items-center gap-1 text-xs font-bold text-brand-600 hover:text-brand-800 transition shrink-0"
 >
 <ChevronLeft className="w-4 h-4" />
 <span>Back</span>
 </Link>
 </div>

 {/* Mobile-First Hierarchy Grid:
     Mobile (< lg): 1. Edge-to-Edge Gallery -> 2. Title, Price & CTAs -> 3. Seller Row -> 4. Specifics & Description -> 5. Inspect Before You Pay
     Desktop (lg+): Left 7 cols (Gallery + Specifics/Description), Right 5 cols (Pricing/CTA + Seller + Inspect Before You Pay) */}
 <div className="grid grid-cols-1 lg:grid-cols-12 lg:gap-8 items-start">
 {/* 1. Image Gallery (Full-bleed on mobile, framed on lg+) */}
 <section className="lg:col-span-7 lg:row-start-1 bg-white border-b border-slate-200 lg:border lg:rounded-2xl overflow-hidden">
 <div
 onClick={() => setLightboxOpen(true)}
 className="aspect-[4/3] sm:aspect-[16/11] bg-slate-100/70 overflow-hidden relative flex items-center justify-center group cursor-zoom-in"
 >
 <img
 src={images[selectedImageIndex]}
 alt={listing.title}
 onError={(e) => {
 const fallback =
 'https://images.unsplash.com/photo-1584438784894-089d6a62b8fa?auto=format&fit=crop&w=1000&q=80';
 if (e.currentTarget.src !== fallback) {
 e.currentTarget.src = fallback;
 }
 }}
 className="w-full h-full object-contain group-hover:scale-105 transition-transform duration-300"
 decoding="async"
 />

 {/* Mode Tag */}
 <div className="absolute top-3 left-3 z-10">
 {listing.mode === 'new' && (
 <span className="inline-flex items-center gap-1 bg-emerald-600 text-white text-xs font-bold px-3 py-1 rounded-full">
 <Sparkles className="w-3.5 h-3.5" /> Brand New
 </span>
 )}
 {listing.mode === 'service' && (
 <span className="inline-flex items-center gap-1 bg-sky-600 text-white text-xs font-bold px-3 py-1 rounded-full">
 <Wrench className="w-3.5 h-3.5" /> Local Handwork
 </span>
 )}
 {listing.mode === 'second-hand' && (
 <span className="inline-flex items-center gap-1 bg-brand-500 text-white text-xs font-bold px-3 py-1 rounded-full">
 <RefreshCw className="w-3.5 h-3.5" /> Second-hand
 </span>
 )}
 </div>

 {/* Floating Heart / Wishlist Button */}
 <button
 type="button"
 onClick={async (e) => {
 e.stopPropagation();
 hapticTap();
 const wasFav = isFavorite(listing._id);
 const nowFav = await toggleFavorite(listing._id);
 if (nowFav !== wasFav) {
 setListing((prev) =>
 prev
 ? {
 ...prev,
 favoritesCount: Math.max(0, (prev.favoritesCount || 0) + (nowFav ? 1 : -1)),
 }
 : prev
 );
 }
 }}
 className={`absolute top-3 right-3 z-10 w-9 h-9 rounded-full flex items-center justify-center transition cursor-pointer ${
 isFavorite(listing._id)
 ? 'bg-rose-50 text-rose-600 border border-rose-200'
 : 'bg-white/95 hover:bg-white text-slate-700 hover:text-rose-600 border border-slate-200'
 }`}
 title={isFavorite(listing._id) ? 'Remove from favorites' : 'Save to favorites'}
 >
 <Heart className={`w-4 h-4 ${isFavorite(listing._id) ? 'fill-rose-500 text-rose-500' : ''}`} />
 </button>

 {/* Hover Click to Expand Overlay */}
 <div className="absolute bottom-3 right-3 bg-slate-900/80 text-white text-[11px] font-semibold px-2.5 py-1 rounded-full opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1">
 <ZoomIn className="w-3.5 h-3.5" />
 <span>Click to expand</span>
 </div>
 </div>

 {/* Thumbnail Strip */}
 {images.length > 1 && (
 <div className="flex gap-2 p-3 overflow-x-auto no-scrollbar border-t border-slate-100">
 {images.map((img, idx) => (
 <button
 key={idx}
 type="button"
 onClick={() => setSelectedImageIndex(idx)}
 className={`relative w-16 h-14 sm:w-20 sm:h-16 rounded-xl overflow-hidden border-2 shrink-0 transition-transform cursor-pointer ${
 selectedImageIndex === idx
 ? 'border-brand-600 ring-2 ring-brand-200 scale-95'
 : 'border-slate-200 opacity-75 hover:opacity-100'
 }`}
 >
 <img src={img} alt="" className="w-full h-full object-cover" loading="lazy" decoding="async" />
 </button>
 ))}
 </div>
 )}
 </section>

 {/* 2. Right Column on Desktop / Immediately Below Gallery on Mobile: Price, CTAs, Seller, Inspect Before You Pay */}
 <div className="lg:col-span-5 lg:col-start-8 lg:row-start-1 lg:row-span-2 lg:space-y-5">
 {/* Pricing & Action Band (flat on mobile, framed on lg+) */}
 <section className="bg-white border-b border-slate-200 lg:border lg:rounded-2xl px-4 sm:px-6 py-5 space-y-4">
 <div className="flex items-center gap-2 flex-wrap">
 <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded-full text-[11px] font-bold">
 <Eye className="w-3.5 h-3.5 text-slate-500" />
 <span>{(listing.views ?? 0).toLocaleString()} {listing.views === 1 ? 'view' : 'views'}</span>
 </span>
 {listing.favoritesCount > 0 && (
 <span className="inline-flex items-center gap-1 bg-rose-50 text-rose-700 border border-rose-100 px-2.5 py-0.5 rounded-full text-[11px] font-bold">
 <Heart className="w-3.5 h-3.5 text-rose-500 fill-rose-500" />
 <span>{listing.favoritesCount} watching</span>
 </span>
 )}
 <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-600 px-2.5 py-0.5 rounded-full text-[11px] font-medium">
 <Clock className="w-3 h-3 text-slate-400" />
 <span>Posted {new Date(listing.createdAt).toLocaleDateString()}</span>
 </span>
 {batchCount > 1 && (
 <a
 href="#batch-drop"
 onClick={(e) => {
 e.preventDefault();
 document.getElementById('batch-drop')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
 }}
 className="inline-flex items-center gap-1 bg-brand-50 text-brand-700 border border-brand-100 px-2.5 py-0.5 rounded-full text-[11px] font-bold"
 >
 <Layers className="w-3 h-3" />
 <span>Batch · {batchCount} items</span>
 </a>
 )}
 </div>

 <div>
 <h1 className="text-xl sm:text-2xl font-black text-slate-900 leading-snug">
 {listing.title}
 </h1>
 <div className="flex items-baseline gap-2 mt-1.5">
 <span className="text-2xl sm:text-3xl font-black text-slate-900">
 {formatPrice(listing.price, listing.priceType)}
 </span>
 <span className="text-xs font-bold text-slate-500 uppercase">NGN</span>
 </div>
 {specPills.length > 0 && (
 <div className="flex flex-wrap gap-1.5 mt-2.5">
 {specPills.map((pill) => (
 <span
 key={pill.key}
 className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-700"
 >
 {pill.text}
 </span>
 ))}
 </div>
 )}
 </div>

 <div className="space-y-2.5 pt-1">
 {isOwnListing ? (
 <>
 <button
 type="button"
 onClick={handleToggleOwnStatus}
 disabled={statusUpdating}
 className={`w-full flex items-center justify-center gap-2 py-3 px-4 font-bold text-xs sm:text-sm rounded-xl transition-colors cursor-pointer disabled:opacity-50 ${
 listing.status === 'active'
 ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
 : 'bg-brand-600 hover:bg-brand-700 text-white'
 }`}
 >
 <CheckCircle className="w-4 h-4" />
 <span>
 {statusUpdating
 ? 'Updating...'
 : listing.status === 'active'
 ? `Mark as ${listing.mode === 'service' ? 'Completed' : 'Sold'}`
 : 'Reactivate Listing'}
 </span>
 </button>
 <Link
 to={`/edit/${listing._id}`}
 className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs sm:text-sm rounded-xl transition-colors border border-slate-200"
 >
 <Edit3 className="w-4 h-4 text-slate-600" />
 <span>Edit Listing</span>
 </Link>
 <Link
 to="/profile"
 className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs sm:text-sm rounded-xl transition-colors border border-slate-200"
 >
 <span>Manage All My Listings</span>
 <ExternalLink className="w-4 h-4 text-slate-500" />
 </Link>
 </>
 ) : listing.status !== 'active' ? (
 <div className="p-3 bg-slate-100 border border-slate-200 rounded-xl text-center text-xs font-bold text-slate-600 capitalize">
 This listing is currently marked as {listing.status}.
 </div>
 ) : (
 <>
 <button
 type="button"
 onClick={handleStartChat}
 className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-brand-600 hover:bg-brand-700 text-white font-bold text-xs sm:text-sm rounded-xl transition-colors cursor-pointer"
 >
 <MessageCircle className="w-4 h-4" />
 <span>
 {listing.mode === 'service'
 ? 'Message Provider'
 : 'Message Seller'}
 </span>
 </button>

 {listing.acceptsOffers !== false && (
 <button
 type="button"
 onClick={handleOpenOfferModal}
 className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs sm:text-sm rounded-xl transition-colors border border-slate-200 cursor-pointer"
 >
 <Tag className="w-4 h-4 text-slate-600" />
 <span>Make an Offer</span>
 </button>
 )}
 </>
 )}
 </div>

 <div data-ai-avoid className="pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
 {!isOwnListing ? (
 <button
 type="button"
 onClick={() => setReportModalOpen(true)}
 className="inline-flex items-center gap-1 hover:text-rose-600 transition-colors cursor-pointer"
 >
 <Flag className="w-3.5 h-3.5" />
 <span>Report</span>
 </button>
 ) : (
 <span className="text-[11px] font-semibold text-slate-500">Your Listing</span>
 )}

 <button
 type="button"
 onClick={handleShareListing}
 className="inline-flex items-center gap-1 hover:text-slate-900 transition-colors cursor-pointer font-medium"
 >
 <Share2 className="w-3.5 h-3.5" />
 <span>{shareFeedback ? 'Link Copied!' : 'Share'}</span>
 </button>
 </div>
 </section>

 {/* Bulk drop: every other item from the same batch, one swipe away */}
 {batchCount > 1 && (
 <section
 id="batch-drop"
 className="bg-white border-y border-slate-200 lg:border lg:rounded-2xl mt-2 lg:mt-0 py-4 space-y-3 scroll-mt-24"
 >
 <div className="flex items-center justify-between gap-3 px-4 sm:px-5">
 <div className="min-w-0">
 <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
 <Layers className="w-3.5 h-3.5 text-brand-600" />
 Part of a {batchCount}-item bulk drop
 </h3>
 <p className="text-[11px] text-slate-500 mt-0.5">
 {isOwnListing ? 'You posted these together in one bulk post.' : `Posted together by ${listing.seller?.name || 'this seller'}. Ask about several in one chat.`}
 </p>
 </div>
 {isOwnListing && (
 <Link
 to={`/edit/${listing._id}`}
 className="shrink-0 inline-flex items-center gap-1 text-[11px] font-bold text-brand-600 hover:text-brand-700"
 >
 <Edit3 className="w-3.5 h-3.5" />
 Edit batch
 </Link>
 )}
 </div>
 <div className="flex gap-2.5 overflow-x-auto px-4 sm:px-5 scroll-px-4 sm:scroll-px-5 pb-1 snap-x no-scrollbar">
 <div className="snap-start shrink-0 w-28">
 <div className="relative aspect-square rounded-xl overflow-hidden border-2 border-brand-600 ring-2 ring-brand-100 bg-slate-100">
 {images[0] && <img src={optimizeImageUrl(images[0], 240)} alt="" className="w-full h-full object-cover" loading="lazy" decoding="async" />}
 <span className="absolute bottom-1 left-1 bg-brand-600 text-white text-[9px] font-bold px-1.5 py-0.5 rounded">Viewing</span>
 </div>
 <div className="mt-1.5 text-xs font-black text-slate-900 truncate">{formatPrice(listing.price, listing.priceType)}</div>
 <div className="text-[11px] text-slate-500 truncate">{listing.title}</div>
 </div>
 {batchItems.map((item) => {
 const cover = item.images?.[0]?.url ? optimizeImageUrl(resolveMediaUrl(item.images[0].url), 240) : '';
 return (
 <Link key={item._id} to={`/listing/${item._id}`} className="snap-start shrink-0 w-28 group">
 <div className="aspect-square rounded-xl overflow-hidden border border-slate-200 bg-slate-100 group-hover:border-slate-300 transition">
 {cover && <img src={cover} alt={item.title} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" loading="lazy" decoding="async" />}
 </div>
 <div className="mt-1.5 text-xs font-black text-slate-900 truncate">{formatPrice(item.price, item.priceType)}</div>
 <div className="text-[11px] text-slate-500 truncate">{item.title}</div>
 </Link>
 );
 })}
 {/* keeps the right edge padded when the strip scrolls */}
 <span className="shrink-0 w-px" aria-hidden />
 </div>
 </section>
 )}

 {/* Seller Trust Band (flat on mobile, framed on lg+, zero nested stat boxes) */}
 <section className="bg-white border-y border-slate-200 lg:border lg:rounded-2xl mt-2 lg:mt-0 px-4 sm:px-5 py-4 space-y-3.5">
 <div className="flex items-center justify-between">
 <h4 className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
 {listing.mode === 'service' ? 'Provider' : 'Seller'}
 </h4>
 <div className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-100">
 <ThumbsUp className="w-3 h-3" />
 <span>
 {sellerStats?.hasReviews
 ? `${sellerStats.positivePercentage}% Positive`
 : listing.seller?.isVerified
 ? 'Verified Member'
 : 'New Seller'}
 </span>
 </div>
 </div>

 <div className="flex items-center gap-3">
 <Link
 to={sellerId ? `/profile/${sellerId}` : '#'}
 className="w-11 h-11 rounded-xl bg-slate-100 text-slate-700 font-bold text-base flex items-center justify-center border border-slate-200 shrink-0 overflow-hidden hover:opacity-90 transition-opacity"
 >
 {listing.seller?.avatar ? (
 <img
 src={resolveMediaUrl(listing.seller.avatar)}
 alt={listing.seller.name}
 className="w-full h-full object-cover"
 decoding="async"
 />
 ) : (
 listing.seller?.name?.charAt(0).toUpperCase() || 'U'
 )}
 </Link>

 <div className="min-w-0 flex-1">
 <div className="flex items-center gap-1.5">
 <Link
 to={sellerId ? `/profile/${sellerId}` : '#'}
 className="font-bold text-slate-900 text-sm truncate hover:underline transition-colors"
 >
 {listing.seller?.name || 'oBuy Seller'}
 </Link>
 {listing.seller?.isVerified && (
 <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" title="Verified Member" />
 )}
 </div>
 <p className="text-xs text-slate-500 truncate">
 {listing.location?.city || 'Nigeria'} •{' '}
 {sellerStats ? `${sellerStats.itemsSoldCount} Sold` : '0 Sold'} •{' '}
 {sellerStats?.responseBadge || 'New Seller'}
 </p>
 </div>

 {sellerId && (
 <Link
 to={`/profile/${sellerId}`}
 className="px-3 py-1.5 rounded-lg text-[11px] font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors shrink-0"
 >
 Profile
 </Link>
 )}
 </div>

 {/* Clean horizontal metrics strip (zero nested boxes) */}
 <div className="grid grid-cols-3 border-t border-slate-100 pt-3 text-center">
 <div>
 <span className="text-[10px] text-slate-400 block font-medium">Rating</span>
 <div className="inline-flex items-center gap-0.5 text-xs font-bold text-amber-600">
 <Star className="w-3 h-3 fill-amber-500 text-amber-500" />
 <span>
 {sellerStats?.hasReviews && sellerStats.averageRating != null
 ? `${sellerStats.averageRating.toFixed(1)}`
 : 'New'}
 </span>
 </div>
 </div>
 <div className="border-l border-slate-100">
 <span className="text-[10px] text-slate-400 block font-medium">Deals</span>
 <span className="text-xs font-bold text-slate-800">
 {sellerStats ? `${sellerStats.itemsSoldCount} Sold` : '0 Sold'}
 </span>
 </div>
 <div className="border-l border-slate-100">
 <span className="text-[10px] text-slate-400 block font-medium">Activity</span>
 <span className="text-xs font-bold text-slate-800 truncate block px-1">
 {sellerStats?.responseBadge || 'New Seller'}
 </span>
 </div>
 </div>

 {listing.seller?.bio && (
 <p className="text-xs text-slate-600 pt-2 border-t border-slate-100 leading-relaxed">
 "{listing.seller.bio}"
 </p>
 )}
 </section>

 {/* Trusted Logistics Band (all physical goods, independent of seller toggles, hidden on services) */}
 {isPhysicalMode(listing.mode) && logisticsMeta?.enabled && (
 <section className="bg-white border-y border-slate-200 lg:border lg:rounded-2xl mt-2 lg:mt-0 px-4 sm:px-5 py-3.5">
 <div className="flex items-center justify-between gap-3">
 <div className="flex items-center gap-2.5 min-w-0">
 <span className="w-9 h-9 rounded-xl bg-brand-50 border border-brand-200/80 text-brand-600 flex items-center justify-center shrink-0">
 <Truck className="w-4 h-4" />
 </span>
 <div className="min-w-0">
 <p className="text-xs font-black text-slate-900 truncate">Need Trusted Delivery?</p>
 <p className="text-[11px] text-slate-500 truncate">
 {logisticsMeta.matchedCount > 0
 ? `${logisticsMeta.matchedCount} vetted agent${logisticsMeta.matchedCount === 1 ? '' : 's'} covering ${listing.location?.city || listing.location?.state || 'this area'}`
 : 'Call oBuy vetted local or inter-state delivery agents'}
 </p>
 </div>
 </div>
 <button
 type="button"
 onClick={() => {
 hapticTap();
 setLogisticsSheetOpen(true);
 }}
 className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold transition shrink-0 cursor-pointer"
 >
 View Agents
 </button>
 </div>
 </section>
 )}

 {/* Inspect Before You Pay Band (honest guidance, no escrow promise) */}
 <section className="bg-emerald-50/80 border-y border-emerald-200/80 lg:border lg:rounded-2xl mt-2 lg:mt-0 px-4 sm:px-5 py-4 space-y-2">
 <div className="flex items-center justify-between gap-3">
 <div className="flex items-center gap-2 text-emerald-900 font-bold text-xs uppercase tracking-wider">
 <Shield className="w-4 h-4 text-emerald-700 shrink-0" />
 <span>{sc.bandTitle}</span>
 </div>
 <button
 type="button"
 onClick={() => {
 hapticTap();
 setSafetyTipsOpen(true);
 }}
 className="text-[11px] font-bold text-emerald-800 hover:text-emerald-950 underline decoration-emerald-300 underline-offset-2 transition-colors cursor-pointer shrink-0"
 >
 {sc.bandLink}
 </button>
 </div>
 <p className="text-xs text-emerald-900/90 leading-relaxed">
 {listing.mode === 'service' ? sc.bandService : sc.bandGoods}
 </p>
 </section>
 </div>

 {/* 3. Item Specifics, Description & Meetup Band (flat key/value list, zero mini-card grid) */}
 <section className="lg:col-span-7 lg:col-start-1 lg:row-start-2 bg-white border-y border-slate-200 lg:border lg:rounded-2xl mt-2 lg:mt-0 px-4 sm:px-6 py-5 space-y-5">
 <div>
 <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-3">
 Item Specifics & Details
 </h3>

 <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3 text-xs border-t border-slate-100 pt-3">
 <div>
 <dt className="text-slate-400 font-medium">
 {listing.mode === 'service' ? 'Listing Type' : 'Condition'}
 </dt>
 <dd className="font-bold text-slate-800 capitalize mt-0.5">
 {listing.mode === 'service'
 ? 'Professional Service'
 : listing.condition === 'not-applicable'
 ? 'Not applicable'
 : listing.condition?.replace('-', ' ') || 'Good (Pre-owned)'}
 </dd>
 </div>

 <div>
 <dt className="text-slate-400 font-medium">Category</dt>
 <dd className="font-bold text-slate-800 mt-0.5">{displayCategory}</dd>
 </div>

 <div>
 <dt className="text-slate-400 font-medium">
 {listing.mode === 'service' ? 'Service Format' : 'Fulfillment'}
 </dt>
 <dd className="font-bold text-emerald-700 mt-0.5">
 {listing.mode === 'service'
 ? listing.serviceType || 'Local Service'
 : listing.allowsDelivery
 ? 'Meetup & Local Delivery'
 : 'Direct Meetup'}
 </dd>
 </div>

 <div>
 <dt className="text-slate-400 font-medium">Payment Model</dt>
 <dd className="font-bold text-slate-800 mt-0.5">
 {listing.mode === 'service' ? 'Pay After Inspection / Milestones' : 'Inspect Before Paying'}
 </dd>
 </div>

 <div>
 <dt className="text-slate-400 font-medium">Location</dt>
 <dd className="font-bold text-slate-800 mt-0.5 line-clamp-2">{placeText}</dd>
 </div>

 <div>
 <dt className="text-slate-400 font-medium">Negotiation</dt>
 <dd className="font-bold text-brand-700 mt-0.5">
 {listing.acceptsOffers !== false ? 'Offers Welcome' : 'Fixed Price'}
 </dd>
 </div>

 {specificEntries.map(([specKey, specVal]) => {
 const SPEC_LABELS = {
 brand: 'Brand',
 model: 'Model',
 storageRam: 'Storage & RAM',
 color: 'Color',
 yearMileage: 'Year / Mileage',
 materialSize: 'Material / Size',
 serviceScope: 'Service Scope',
 };
 const formattedLabel =
 listing.mode !== 'service' && !SPEC_LABELS[specKey]
 ? getSpecLabel(specKey, listing.mode, listing.category)
 : SPEC_LABELS[specKey] ||
 specKey
 .replace(/([A-Z])/g, ' $1')
 .replace(/^./, (ch) => ch.toUpperCase())
 .trim();
 return (
 <div key={specKey}>
 <dt className="text-slate-400 font-medium">{formattedLabel}</dt>
 <dd className="font-bold text-slate-800 mt-0.5 truncate">{specVal}</dd>
 </div>
 );
 })}
 </dl>
 </div>

 {/* Honest Flaw Disclosure if provided */}
 {listing.flawDescription && (
 <div className="pt-4 border-t border-slate-100 text-xs text-amber-950 space-y-1">
 <p className="font-bold flex items-center gap-1.5 text-amber-800">
 <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
 <span>Seller Flaw & Cosmetic Disclosure</span>
 </p>
 <p className="leading-relaxed text-slate-700">{listing.flawDescription}</p>
 </div>
 )}

 {/* Service Availability Note if present */}
 {listing.availabilityNotes && (
 <div className="pt-4 border-t border-slate-100 text-xs text-sky-900 space-y-1">
 <p className="font-bold flex items-center gap-1.5">
 <Clock className="w-3.5 h-3.5 text-sky-600" />
 <span>Availability & Scheduling Notes</span>
 </p>
 <p className="text-slate-700">{listing.availabilityNotes}</p>
 </div>
 )}

 {/* Description Body */}
 <div className="pt-4 border-t border-slate-100">
 <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">
 {listing.mode === 'service' ? 'Service Description' : 'Seller Description'}
 </h4>
 <p className="text-xs sm:text-sm text-slate-700 whitespace-pre-line leading-relaxed">
 {listing.description}
 </p>
 </div>

 {/* Preferred Meetup Guidance / Service Area Note */}
 {(listing.mode !== 'service' || Boolean(listing.preferredMeetup)) && (
 <div className="pt-4 border-t border-slate-100 space-y-1">
 <h4 className="text-xs font-bold text-emerald-800 flex items-center gap-1.5">
 <MapPin className="w-4 h-4 text-emerald-600 shrink-0" />
 <span>
 {listing.mode === 'service' ? 'Service Area / Location Note' : "Seller's Preferred Meetup Spot"}
 </span>
 </h4>
 <p className="text-xs text-slate-600 leading-relaxed">
 {listing.preferredMeetup ||
 'Public meetup location (busy shopping plaza, supermarket parking, mall entrance, or bank security post).'}
 </p>
 </div>
 )}
 </section>
 </div>

 {/* Similar / Related Neighborhood Listings */}
 {relatedListings.length > 0 && (
 <div className="mt-8 lg:mt-12 px-4 lg:px-0 pt-6 border-t border-slate-200">
 <div className="flex items-center justify-between mb-4">
 <div>
 <h3 className="text-lg sm:text-xl font-black text-slate-900">
 More in {displayCategory}
 </h3>
 <p className="text-xs text-slate-500">Discover other verified deals and handwork nearby</p>
 </div>
 <Link
 to="/market"
 className="text-xs font-bold text-brand-600 hover:text-brand-800 transition"
 >
 Browse all in Market →
 </Link>
 </div>
 <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
 {relatedListings.slice(0, 5).map((item) => (
 <ListingCard key={item._id} listing={item} />
 ))}
 </div>
 </div>
 )}
 </div>

 {/* Native Pinch-to-Zoom & Swipe Lightbox */}
 <PhotoLightbox
 open={lightboxOpen}
 images={images}
 currentIndex={selectedImageIndex}
 onChangeIndex={setSelectedImageIndex}
 onClose={() => setLightboxOpen(false)}
 title={listing.title}
 />

 {/* Make an Offer Sheet / Modal */}
 <ResponsiveSheet
 open={offerModalOpen}
 onClose={() => setOfferModalOpen(false)}
 title="Make an Offer"
 description="Negotiate a direct price with the seller"
 maxWidth="max-w-md"
 bodyClassName="px-5 pt-3 pb-6 sm:p-6 space-y-4"
 >
 {offerSuccess ? (
 <div className="p-4 bg-emerald-50 text-emerald-800 rounded-2xl text-xs font-semibold text-center space-y-1">
 <CheckCircle2 className="w-6 h-6 text-emerald-600 mx-auto mb-1" />
 <p>Offer sent to seller!</p>
 <p className="text-[11px] text-emerald-600 font-normal">Redirecting you to the chat thread...</p>
 </div>
 ) : (
 <form onSubmit={handleSubmitOffer} className="space-y-4">
 <div>
 <div className="flex items-center justify-between text-xs mb-1">
 <span className="text-slate-500 font-medium">Asking Price:</span>
 <span className="font-bold text-slate-900">₦{Number(listing.price || 0).toLocaleString()}</span>
 </div>

 <label className="block text-xs font-bold text-slate-700 mb-1">
 Your Proposed Price (₦)
 </label>
 <input
 type="number"
 value={offerAmount}
 onChange={(e) => setOfferAmount(e.target.value)}
 required
 min={1}
 className="w-full text-sm font-bold text-slate-900 border-2 border-brand-200 focus:border-brand-600 rounded-2xl p-2.5 focus:outline-none focus:ring-4 focus:ring-brand-100 transition"
 />
 </div>

 {/* Quick Offer Suggestion Chips */}
 <div>
 <span className="text-[11px] text-slate-400 block mb-1.5 font-medium">
 Quick suggestions:
 </span>
 <div className="flex gap-2">
 {discountChips.map((chip) => (
 <button
 key={chip.label}
 type="button"
 onClick={() => {
 hapticTap();
 setOfferAmount(chip.val.toString());
 }}
 className="flex-1 py-1.5 px-2 bg-slate-100 hover:bg-brand-50 hover:text-brand-600 hover:border-brand-200 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 transition cursor-pointer"
 >
 {chip.label} (₦{chip.val.toLocaleString()})
 </button>
 ))}
 </div>
 </div>

 <div>
 <label className="block text-xs font-bold text-slate-700 mb-1">
 Optional Note to Seller
 </label>
 <textarea
 rows={2}
 value={offerNote}
 onChange={(e) => setOfferNote(e.target.value)}
 placeholder="e.g. Can pick up today with cash in Ikeja..."
 className="w-full text-xs border border-slate-300 rounded-2xl p-2.5 focus:outline-none focus:border-brand-600 transition"
 ></textarea>
 </div>

 <button
 type="submit"
 disabled={offerSubmitting || !offerAmount}
 className="w-full py-3 bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white font-bold text-xs sm:text-sm rounded-2xl transition cursor-pointer flex items-center justify-center gap-2"
 >
 <Send className="w-4 h-4" />
 <span>{offerSubmitting ? 'Sending Offer...' : 'Send Offer to Seller'}</span>
 </button>
 </form>
 )}
 </ResponsiveSheet>

 {/* Safety Tips Sheet / Modal */}
 {/* Share sheet: WhatsApp, Status card, Copy link */}
 <ResponsiveSheet
 open={shareSheetOpen}
 onClose={() => setShareSheetOpen(false)}
 title="Share listing"
 maxWidth="max-w-sm"
 bodyClassName="px-5 pt-3 pb-6 sm:p-6"
 >
 <div className="space-y-2">
 <button
 type="button"
 onClick={handleShareWhatsApp}
 className="w-full flex items-center gap-3 px-3 py-3 rounded-xl border border-slate-200 hover:bg-slate-50 transition text-left cursor-pointer"
 >
 <span className="w-9 h-9 rounded-full bg-emerald-50 border border-emerald-100 flex items-center justify-center shrink-0">
 <MessageCircle className="w-4 h-4 text-emerald-600" />
 </span>
 <span className="min-w-0 flex-1">
 <span className="block text-xs font-bold text-slate-900">Share to WhatsApp</span>
 <span className="block text-[11px] text-slate-500">Send to a chat or group</span>
 </span>
 </button>
 <button
 type="button"
 onClick={handleStatusCard}
 disabled={cardBusy}
 className="w-full flex items-center gap-3 px-3 py-3 rounded-xl border border-slate-200 hover:bg-slate-50 transition text-left cursor-pointer disabled:opacity-60"
 >
 <span className="w-9 h-9 rounded-full bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
 {cardBusy ? (
 <Loader2 className="w-4 h-4 text-slate-500 animate-spin" />
 ) : (
 <Download className="w-4 h-4 text-slate-600" />
 )}
 </span>
 <span className="min-w-0 flex-1">
 <span className="block text-xs font-bold text-slate-900">Status card</span>
 <span className="block text-[11px] text-slate-500">
 {cardBusy ? 'Creating image...' : 'Photo, price and link, sized for WhatsApp Status'}
 </span>
 </span>
 </button>
 <button
 type="button"
 onClick={handleCopyLink}
 className="w-full flex items-center gap-3 px-3 py-3 rounded-xl border border-slate-200 hover:bg-slate-50 transition text-left cursor-pointer"
 >
 <span className="w-9 h-9 rounded-full bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
 <Link2 className="w-4 h-4 text-slate-600" />
 </span>
 <span className="min-w-0 flex-1">
 <span className="block text-xs font-bold text-slate-900">{shareFeedback ? 'Copied' : 'Copy link'}</span>
 <span className="block text-[11px] text-slate-500 truncate">
 {listingShareUrl(listing).replace(/^https?:\/\//, '')}
 </span>
 </span>
 </button>
 {typeof navigator !== 'undefined' && navigator.share && (
 <button
 type="button"
 onClick={handleMoreApps}
 className="w-full pt-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800 transition cursor-pointer"
 >
 More apps
 </button>
 )}
 </div>
 </ResponsiveSheet>

 <MarkSoldSheet
 open={markSoldOpen}
 listing={listing}
 onClose={() => setMarkSoldOpen(false)}
 onSold={() => {
 setListing((prev) => (prev ? { ...prev, status: 'sold' } : prev));
 listingDetailCache.delete(listing._id);
 marketListingsCache.clear();
 landingRouteCache.clear();
 profileRouteCache.clear();
 }}
 />

 <ResponsiveSheet
 open={safetyTipsOpen}
 onClose={() => setSafetyTipsOpen(false)}
 title={sc.tipsTitle}
 description={sc.tipsDescription}
 maxWidth="max-w-md"
 bodyClassName="px-5 pt-3 pb-6 sm:p-6"
 >
 <div className="flex justify-end -mt-1 mb-3">
 <SafetyLangToggle />
 </div>
 <ol className="space-y-3.5">
 {safetyTipsFor(safetyLang, listing.mode).map((tip, idx) => (
 <li key={idx} className="flex items-start gap-3">
 <span className="w-5 h-5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold flex items-center justify-center shrink-0 mt-px">
 {idx + 1}
 </span>
 <span className="text-xs text-slate-700 leading-relaxed">{tip}</span>
 </li>
 ))}
 </ol>
 <button
 type="button"
 onClick={() => setSafetyTipsOpen(false)}
 className="mt-5 w-full py-2.5 text-xs font-bold text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-xl transition cursor-pointer"
 >
 {sc.gotIt}
 </button>
 </ResponsiveSheet>

 {/* Report Listing Sheet / Modal */}
 <ResponsiveSheet
 open={reportModalOpen}
 onClose={() => setReportModalOpen(false)}
 title="Report this Listing"
 description="Help keep oBuy safe by flagging suspicious or prohibited posts"
 maxWidth="max-w-md"
 bodyClassName="px-5 pt-3 pb-6 sm:p-6 space-y-4"
 >
 {reportSuccess ? (
 <div className="p-4 bg-emerald-50 text-emerald-800 rounded-2xl text-xs font-medium">
 Thank you. Your report has been submitted for review.
 </div>
 ) : (
 <form onSubmit={handleReportSubmit} className="space-y-4">
 <div>
 <label className="block text-xs font-semibold text-slate-700 mb-1">Reason</label>
 <select
 value={reportReason}
 onChange={(e) => setReportReason(e.target.value)}
 className="w-full text-xs border border-slate-300 rounded-xl p-2.5"
 >
 <option value="spam">Spam or Duplicate</option>
 <option value="fraud-scam">Suspected Fraud or Scam</option>
 <option value="prohibited-item">Prohibited or Illegal Item/Service</option>
 <option value="inappropriate-content">Inappropriate Content</option>
 <option value="other">Other Violation</option>
 </select>
 </div>

 <div>
 <label className="block text-xs font-semibold text-slate-700 mb-1">Additional Details</label>
 <textarea
 rows={3}
 value={reportDetails}
 onChange={(e) => setReportDetails(e.target.value)}
 placeholder="Provide additional context to help our moderators..."
 className="w-full text-xs border border-slate-300 rounded-xl p-2.5 focus:outline-none"
 ></textarea>
 </div>

 <div className="flex items-center justify-end gap-2 pt-2">
 <button
 type="button"
 onClick={() => setReportModalOpen(false)}
 className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
 >
 Cancel
 </button>
 <button
 type="submit"
 disabled={reportSubmitting}
 className="px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold rounded-xl cursor-pointer"
 >
 {reportSubmitting ? 'Submitting...' : 'Submit Report'}
 </button>
 </div>
 </form>
 )}
 </ResponsiveSheet>

 <LogisticsMatchSheet
 open={logisticsSheetOpen}
 onClose={() => setLogisticsSheetOpen(false)}
 pickupState={listing?.state || listing?.location?.state || ''}
 pickupLga={listing?.lga || listing?.location?.lga || ''}
 pickupCity={listing?.location?.city || ''}
 itemTitle={listing?.title || ''}
 />
 </div>
 </PullToRefresh>
 );
}
