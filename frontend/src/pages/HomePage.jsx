import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMode } from '../context/ModeContext';
import { useAuth } from '../context/AuthContext';
import API from '../services/api';
import { getSocket } from '../services/socket';
import { calculateDistanceKm, resolveAreaAnchor, getCurrentLngLat, clampRadiusKm } from '../utils/geo';
import { marketListingsCache } from '../utils/routeCache';
import { useToast } from '../context/ToastContext';
import {
 CATEGORIES_BY_MODE as TAXONOMY_CATEGORIES,
 isPhysicalMode,
 categoryLabel,
 getFilterKeysForCategory,
 categoryHidesCondition,
 getSpecLabel,
 FILTERABLE_SPEC_KEYS,
} from '../shared/taxonomy';
import { normalizeStateName, getPopularAreas, parseLgaFilter, getState, AREA_ALIASES } from '../shared/nigeria';
import ListingCard from '../components/ListingCard';
import FilterSidebar from '../components/FilterSidebar';
import SafetyBanner from '../components/SafetyBanner';
import PullToRefresh from '../components/PullToRefresh';
import ResponsiveSheet from '../components/ResponsiveSheet';
import {
 Search,
 SlidersHorizontal,
 RefreshCw,
 Sparkles,
 Wrench,
 AlertCircle,
 LayoutGrid,
 List,
 X,
 Loader2,
 Bookmark,
 BookmarkCheck,
} from 'lucide-react';

// Category pills come from the shared taxonomy ('All' first)
const CATEGORIES_BY_MODE = Object.fromEntries(
 Object.entries(TAXONOMY_CATEGORIES).map(([m, list]) => [m, ['All', ...list.filter((c) => c !== 'Other')]])
);

// Persisted IndexedDB-backed SWR cache for instant return & offline viewing
const PAGE_SIZE = 24;
const listingsCache = marketListingsCache;
const unpackCachedFeed = (entry) => {
 if (!entry) return null;
 if (Array.isArray(entry)) {
 return { items: entry, total: entry.length, totalPages: 1, currentPage: 1 };
 }
 if (Array.isArray(entry.items)) {
 return {
 items: entry.items,
 total: Number(entry.total) || entry.items.length,
 totalPages: Number(entry.totalPages) || 1,
 currentPage: Number(entry.currentPage) || 1,
 };
 }
 return null;
};
const setBoundedCache = (key, payload) => {
 listingsCache.set(key, payload);
};
let lastMarketScrollY = 0;

export default function HomePage() {
 const { user, loading: authLoading, openAuthModal } = useAuth();
 const { showToast } = useToast();
 const [searchParams, setSearchParams] = useSearchParams();
 const {
 mode,
 setMode,
 searchQuery,
 setSearchQuery,
 selectedCategory,
 setSelectedCategory,
 radiusKm,
 setRadiusKm,
 distanceAnchor,
 setDistanceAnchor,
 userLocation,
 } = useMode();
 const [locating, setLocating] = useState(false);

 const [sortBy, setSortBy] = useState('newest');
 const [priceFilter, setPriceFilter] = useState({ min: '', max: '' });
 const [conditionFilter, setConditionFilter] = useState('all');
 // State / LGA filters (lga may be a comma list for multi-LGA areas such as "Benin City")
 const [stateFilter, setStateFilter] = useState('');
 const [lgaFilter, setLgaFilter] = useState('');
 // Category-aware spec filters, e.g. { brand: 'Apple', storage: '128GB' }
 const [specFilters, setSpecFilters] = useState({});
 const [savingSearch, setSavingSearch] = useState(false);
 const [savedSignature, setSavedSignature] = useState('');
 const specKey = JSON.stringify(specFilters);

 // Marketplace View Mode: 'grid' vs 'list'
 const [viewMode, setViewMode] = useState('grid');
 // Mobile Filter Drawer State
 const [mobileFilterDrawerOpen, setMobileFilterDrawerOpen] = useState(false);

 // Sync URL query params when navigated via deep link, Footer or a saved-search push:
 // ?mode= ?category= ?search= ?state= ?lga= ?minPrice= ?maxPrice= ?condition= ?spec_<key>= ?saved=
 useEffect(() => {
 const urlMode = searchParams.get('mode');
 const urlCategory = searchParams.get('category');
 const urlSearch = searchParams.get('search');
 const urlState = searchParams.get('state');
 const urlLga = searchParams.get('lga');
 const urlMin = searchParams.get('minPrice');
 const urlMax = searchParams.get('maxPrice');
 const urlCondition = searchParams.get('condition');
 const urlSaved = searchParams.get('saved');
 const urlRadius = clampRadiusKm(searchParams.get('radius'));
 const urlNear = (searchParams.get('near') || '').split(',').map(Number);
 const urlNearLabel = (searchParams.get('nearLabel') || '').slice(0, 60);
 const urlSpecs = {};
 FILTERABLE_SPEC_KEYS.forEach((k) => {
 const v = searchParams.get(`spec_${k}`);
 if (v) urlSpecs[k] = v.slice(0, 60);
 });

 const hasDistanceParam = Boolean(urlRadius && urlNear.length === 2 && urlNear.every(Number.isFinite));
 const hasFilterParams = Boolean(
 (urlMode && ['second-hand', 'new', 'service'].includes(urlMode)) ||
 urlCategory ||
 urlSearch !== null ||
 urlState !== null ||
 urlLga !== null ||
 urlMin !== null ||
 urlMax !== null ||
 urlCondition ||
 Object.keys(urlSpecs).length > 0 ||
 hasDistanceParam
 );
 const hasValidSavedParam = Boolean(urlSaved && /^[a-f0-9]{24}$/i.test(urlSaved));

 if (!hasFilterParams && !hasValidSavedParam) return;

 const targetMode = urlMode && ['second-hand', 'new', 'service'].includes(urlMode) ? urlMode : mode;

 if (hasFilterParams) {
 if (urlMode && ['second-hand', 'new', 'service'].includes(urlMode)) {
 setMode(urlMode);
 }
 setSelectedCategory(
 urlCategory
 ? isPhysicalMode(targetMode)
 ? categoryLabel(targetMode, urlCategory)
 : urlCategory
 : 'All'
 );
 setSearchQuery(urlSearch !== null ? urlSearch : '');

 if (urlState !== null || urlLga !== null) {
 const st = normalizeStateName(urlState || '') || '';
 setStateFilter(st);
 setLgaFilter(parseLgaFilter(st || null, urlLga || '').join(','));
 } else {
 setStateFilter('');
 setLgaFilter('');
 }

 if (urlMin !== null || urlMax !== null) {
 setPriceFilter({ min: urlMin || '', max: urlMax || '' });
 } else {
 setPriceFilter({ min: '', max: '' });
 }

 setConditionFilter(
 targetMode === 'second-hand' &&
 urlCondition &&
 ['like-new', 'good', 'fair', 'for-parts'].includes(urlCondition)
 ? urlCondition
 : 'all'
 );
 setSpecFilters(targetMode === 'service' ? {} : urlSpecs);

 // Saved search with a distance: ?radius=15&near=<lng>,<lat>&nearLabel=Ikeja
 if (hasDistanceParam) {
 setDistanceAnchor({ type: 'point', coordinates: urlNear, label: urlNearLabel || 'Saved location' });
 setRadiusKm(urlRadius);
 } else {
 setDistanceAnchor(null);
 setRadiusKm('all');
 }
 }

 // Wait for auth hydration before firing /saved-searches/:id/seen so signed-in deep links never drop the ack
 if (hasValidSavedParam && authLoading && !user) {
 if (hasFilterParams) {
 setSearchParams({ saved: urlSaved }, { replace: true });
 }
 return;
 }

 if (hasValidSavedParam && user) {
 API.post(`/saved-searches/${urlSaved}/seen`).catch(() => {});
 }

 setSearchParams({}, { replace: true });
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [searchParams, user, authLoading, setMode, setSelectedCategory, setSearchQuery, setRadiusKm, setDistanceAnchor, setSearchParams]);

 // Spec filters belong to one category: drop them when the category or mode changes
 const specScopeRef = useRef(`${mode}|${selectedCategory}`);
 useEffect(() => {
 const scope = `${mode}|${selectedCategory}`;
 if (specScopeRef.current !== scope) {
 specScopeRef.current = scope;
 const allowed = getFilterKeysForCategory(mode, selectedCategory);
 setSpecFilters((prev) => {
 const kept = Object.fromEntries(Object.entries(prev).filter(([k]) => allowed.includes(k)));
 return Object.keys(kept).length === Object.keys(prev).length ? prev : kept;
 });
 }
 }, [mode, selectedCategory]);

 const specFilterKeys = mode === 'service' ? [] : getFilterKeysForCategory(mode, selectedCategory);
 const hideConditionFilter = mode !== 'second-hand' || categoryHidesCondition(mode, selectedCategory);

 // Clear any active used-condition filter when switching to Brand-New, Services, or conditionless categories
 useEffect(() => {
 if (hideConditionFilter && conditionFilter !== 'all') {
 setConditionFilter('all');
 }
 }, [hideConditionFilter, conditionFilter]);

 const handleStateFilterChange = (value) => {
 setStateFilter(normalizeStateName(value || '') || '');
 setLgaFilter('');
 };

 const handleSpecChange = (key, value) => {
 setSpecFilters((prev) => {
 const next = { ...prev };
 if (value) next[key] = value;
 else delete next[key];
 return next;
 });
 };

 const socketRef = useRef(null);
 const fetchAbortRef = useRef(null);
 const categories = CATEGORIES_BY_MODE[mode] || CATEGORIES_BY_MODE['second-hand'];

 // Distance filter. "Anywhere" (radiusKm 'all') never geo filters. With a radius, distance is
 // measured from an explicit anchor (GPS or a saved point) or else the selected State / LGA.
 const stateDef = getState(stateFilter);
 const areaAnchor = stateDef
 ? resolveAreaAnchor({
 state: stateDef.name,
 stateLabel: stateDef.name === 'FCT' ? 'Abuja' : stateDef.label,
 stateCoordinates: stateDef.coordinates,
 lga: lgaFilter,
 popularAreas: getPopularAreas(stateDef.name),
 aliases: AREA_ALIASES,
 })
 : null;
 const radiusActive = radiusKm !== 'all' && Number(radiusKm) > 0;
 const effectiveAnchor = radiusActive ? distanceAnchor || areaAnchor : null;
 const anchorKey = effectiveAnchor ? `${effectiveAnchor.coordinates.join(',')}|${radiusKm}` : 'anywhere';

 // Cache key generator
 const getCacheKey = () => {
 return JSON.stringify({
 mode,
 category: selectedCategory,
 search: searchQuery.trim().toLowerCase(),
 minPrice: priceFilter.min,
 maxPrice: priceFilter.max,
 condition: conditionFilter,
 state: stateFilter,
 lga: lgaFilter,
 specs: specFilters,
 radiusKm,
 sort: sortBy,
 near: anchorKey,
 userId: user?._id || user?.id || 'guest',
 });
 };

 const initialKey = getCacheKey();
 const cachedInitial = unpackCachedFeed(listingsCache.get(initialKey));

 // Synchronously initialize state so cached results render instantly with zero delay
 const [listings, setListings] = useState(() => cachedInitial?.items || []);
 const [currentPage, setCurrentPage] = useState(() => cachedInitial?.currentPage || 1);
 const [totalPages, setTotalPages] = useState(() => cachedInitial?.totalPages || 1);
 const [totalCount, setTotalCount] = useState(() => cachedInitial?.total || 0);
 const [loading, setLoading] = useState(() => !cachedInitial);
 const [loadingMore, setLoadingMore] = useState(false);
 const [, setError] = useState(null);

 // Scroll restoration on return to /market (rAF throttled for 60fps mobile scrolling)
 useEffect(() => {
 if (lastMarketScrollY > 0) {
 window.scrollTo(0, lastMarketScrollY);
 }
 let rafId = null;
 const handleScroll = () => {
 if (rafId !== null) return;
 rafId = requestAnimationFrame(() => {
 lastMarketScrollY = window.scrollY;
 rafId = null;
 });
 };
 window.addEventListener('scroll', handleScroll, { passive: true });
 return () => {
 window.removeEventListener('scroll', handleScroll);
 if (rafId !== null) cancelAnimationFrame(rafId);
 };
 }, []);

 const fetchListings = async (silent = false, targetPage = 1, append = false, forceFresh = false) => {
 const cacheKey = getCacheKey();
 const cachedFeed = !append && !forceFresh ? unpackCachedFeed(listingsCache.get(cacheKey)) : null;

 // Cancel any superseded non-append request so rapid tab/filter clicks never race
 if (!append && fetchAbortRef.current) {
 fetchAbortRef.current.abort();
 }
 const controller = !append ? new AbortController() : null;
 if (controller) {
 fetchAbortRef.current = controller;
 }

 if (!append) {
 if (cachedFeed && cachedFeed.items.length >= 0) {
 setListings(cachedFeed.items);
 setTotalCount(cachedFeed.total);
 setTotalPages(cachedFeed.totalPages);
 setCurrentPage(cachedFeed.currentPage);
 setLoading(false);
 } else if (!silent) {
 setListings([]);
 setLoading(true);
 }
 } else {
 setLoadingMore(true);
 }

 setError(null);

 try {
 const params = {
 mode,
 sort: sortBy,
 page: targetPage,
 limit: PAGE_SIZE,
 };

 if (forceFresh) {
 params.fresh = '1';
 params._t = Date.now();
 }

 if (searchQuery.trim()) params.search = searchQuery.trim();
 if (selectedCategory && selectedCategory !== 'All') params.category = selectedCategory;
 if (priceFilter.min) params.minPrice = priceFilter.min;
 if (priceFilter.max) params.maxPrice = priceFilter.max;
 if (conditionFilter !== 'all' && !hideConditionFilter) params.condition = conditionFilter;
 if (stateFilter) params.state = stateFilter;
 if (lgaFilter) params.lga = lgaFilter;
 if (mode !== 'service') {
 Object.entries(specFilters).forEach(([k, v]) => {
 if (v) params[`spec_${k}`] = v;
 });
 }

 // Distance: only sent with a radius and an anchor, so "Anywhere" returns everything
 if (effectiveAnchor) {
 params.lng = effectiveAnchor.coordinates[0];
 params.lat = effectiveAnchor.coordinates[1];
 params.radiusKm = Number(radiusKm);
 }

 const res = await API.get('/listings', {
 params,
 ...(forceFresh ? { skipDedupe: true } : {}),
 ...(controller ? { signal: controller.signal } : {}),
 });
 if (controller?.signal.aborted) return;
 if (res.data?.success) {
 let freshListings = res.data.listings || [];

 // Compute distance in kilometers client-side for immediate display badge
 const currentCoords =
 effectiveAnchor?.coordinates ||
 (distanceAnchor?.type === 'gps' ? distanceAnchor.coordinates : null) ||
 userLocation.coordinates ||
 user?.location?.coordinates ||
 null;

 if (currentCoords && currentCoords.length === 2 && currentCoords[0] !== 0) {
 freshListings = freshListings.map((item) => {
 if (item.location?.coordinates?.length === 2 && item.location.coordinates[0] !== 0) {
 // GeoJSON coordinates are [longitude, latitude]
 const d = calculateDistanceKm(
 currentCoords[0],
 currentCoords[1],
 item.location.coordinates[0],
 item.location.coordinates[1]
 );
 return { ...item, distanceKm: d };
 }
 return item;
 });

 if (effectiveAnchor) {
 freshListings = freshListings.filter(
 (item) => item.distanceKm == null || item.distanceKm <= Number(radiusKm)
 );
 }
 }

 const nextTotal = Number(res.data.total ?? freshListings.length);
 const nextTotalPages = Math.max(1, Number(res.data.totalPages ?? 1));
 const nextPage = Number(res.data.currentPage ?? targetPage);

 setTotalCount(nextTotal);
 setTotalPages(nextTotalPages);
 setCurrentPage(nextPage);

 if (append) {
 setListings((prev) => {
 const seen = new Set(prev.map((item) => item._id));
 const merged = [...prev, ...freshListings.filter((item) => !seen.has(item._id))];
 setBoundedCache(cacheKey, {
 items: merged,
 total: nextTotal,
 totalPages: nextTotalPages,
 currentPage: nextPage,
 });
 return merged;
 });
 } else {
 setBoundedCache(cacheKey, {
 items: freshListings,
 total: nextTotal,
 totalPages: nextTotalPages,
 currentPage: nextPage,
 });
 setListings(freshListings);
 }
 }
 } catch (err) {
 if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return;
 console.error('Failed to fetch listings:', err);
 if (!cachedFeed && !append) {
 setError('Could not load listings. Please check if backend is running.');
 }
 if (forceFresh) throw err;
 } finally {
 if (!controller || fetchAbortRef.current === controller) {
 setLoading(false);
 setLoadingMore(false);
 }
 }
 };

 const fetchListingsRef = useRef(fetchListings);
 fetchListingsRef.current = fetchListings;

 const listingsRef = useRef(listings);
 listingsRef.current = listings;

 const feedStateRef = useRef({
 cacheKey: initialKey,
 totalCount,
 totalPages,
 currentPage,
 });
 feedStateRef.current = {
 cacheKey: getCacheKey(),
 totalCount,
 totalPages,
 currentPage,
 };

 const handleLoadMore = () => {
 if (loadingMore || loading || currentPage >= totalPages) return;
 fetchListings(true, currentPage + 1, true);
 };

 // Hydrate from IndexedDB if offline/cold boot, and re-sync automatically when back online
 useEffect(() => {
 const key = getCacheKey();
 const unsub = listingsCache.subscribe(() => {
 const hydrated = unpackCachedFeed(listingsCache.get(key));
 if (hydrated && hydrated.items.length > 0) {
 setListings((prev) => (prev.length === 0 ? hydrated.items : prev));
 setTotalCount((prev) => prev || hydrated.total);
 setTotalPages((prev) => Math.max(prev, hydrated.totalPages));
 setLoading(false);
 }
 });
 const onOnline = () => fetchListingsRef.current(true, 1, false);
 window.addEventListener('obuy:online', onOnline);
 return () => {
 unsub();
 window.removeEventListener('obuy:online', onOnline);
 };
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [mode, selectedCategory, searchQuery, sortBy, anchorKey, conditionFilter, priceFilter, stateFilter, lgaFilter, specKey, user]);

 // Real-time background sync via Socket.io
 const liveInsertBlockedRef = useRef(false);
 useEffect(() => {
 socketRef.current = getSocket();

 const handleListingCreated = (newListing) => {
 if (!newListing?._id) return;
 if (user) {
 const currentUserId = (user._id || user.id)?.toString();
 const sellerId = (newListing.seller?._id || newListing.seller?.id || newListing.seller)?.toString();
 if (currentUserId && sellerId && currentUserId === sellerId) return;
 }
 if (newListing.mode !== mode && mode !== 'all') return;
 // A live insert would ignore the active filters, so only do it on the unfiltered feed
 if (liveInsertBlockedRef.current) return;

 const current = listingsRef.current;
 if (current.some((item) => item._id === newListing._id)) return;
 const { cacheKey, totalCount: curTotal, totalPages: curTotalPages, currentPage: curPage } = feedStateRef.current;
 const updated = [newListing, ...current];
 const nextTotal = Math.max(curTotal + 1, updated.length);
 listingsRef.current = updated;
 feedStateRef.current = { cacheKey, totalCount: nextTotal, totalPages: curTotalPages, currentPage: curPage };
 setListings(updated);
 setTotalCount(nextTotal);
 setBoundedCache(cacheKey, { items: updated, total: nextTotal, totalPages: curTotalPages, currentPage: curPage });
 };

 const handleListingUpdated = (editedListing) => {
 if (!editedListing?._id) return;
 const current = listingsRef.current;
 if (!current.some((item) => item._id === editedListing._id)) return;
 const { cacheKey, totalCount: curTotal, totalPages: curTotalPages, currentPage: curPage } = feedStateRef.current;
 const updated = current.map((item) =>
 item._id === editedListing._id ? { ...item, ...editedListing } : item
 );
 const nextTotal = Math.max(curTotal, updated.length);
 listingsRef.current = updated;
 setListings(updated);
 setBoundedCache(cacheKey, { items: updated, total: nextTotal, totalPages: curTotalPages, currentPage: curPage });
 };

 const handleListingStatusChanged = ({ id, status }) => {
 if (!id) return;
 const current = listingsRef.current;
 if (!current.some((item) => item._id === id)) return;
 const { cacheKey, totalCount: curTotal, totalPages: curTotalPages, currentPage: curPage } = feedStateRef.current;
 const isRemoved = status === 'sold' || status === 'completed' || status === 'inactive';
 const updated = isRemoved
 ? current.filter((item) => item._id !== id)
 : current.map((item) => (item._id === id ? { ...item, status } : item));
 const nextTotal = isRemoved
 ? Math.max(updated.length, curTotal - 1)
 : Math.max(curTotal, updated.length);
 listingsRef.current = updated;
 feedStateRef.current = { cacheKey, totalCount: nextTotal, totalPages: curTotalPages, currentPage: curPage };
 setListings(updated);
 if (isRemoved) setTotalCount(nextTotal);
 setBoundedCache(cacheKey, { items: updated, total: nextTotal, totalPages: curTotalPages, currentPage: curPage });
 };

 const handleListingDeleted = ({ id }) => {
 if (!id) return;
 const current = listingsRef.current;
 if (!current.some((item) => item._id === id)) return;
 const { cacheKey, totalCount: curTotal, totalPages: curTotalPages, currentPage: curPage } = feedStateRef.current;
 const updated = current.filter((item) => item._id !== id);
 const nextTotal = Math.max(updated.length, curTotal - 1);
 listingsRef.current = updated;
 feedStateRef.current = { cacheKey, totalCount: nextTotal, totalPages: curTotalPages, currentPage: curPage };
 setListings(updated);
 setTotalCount(nextTotal);
 setBoundedCache(cacheKey, { items: updated, total: nextTotal, totalPages: curTotalPages, currentPage: curPage });
 };

 socketRef.current.on('listing_created', handleListingCreated);
 socketRef.current.on('listing_updated', handleListingUpdated);
 socketRef.current.on('listing_status_changed', handleListingStatusChanged);
 socketRef.current.on('listing_deleted', handleListingDeleted);

 return () => {
 if (socketRef.current) {
 socketRef.current.off('listing_created', handleListingCreated);
 socketRef.current.off('listing_updated', handleListingUpdated);
 socketRef.current.off('listing_status_changed', handleListingStatusChanged);
 socketRef.current.off('listing_deleted', handleListingDeleted);
 }
 };
 }, [mode, user]);

 // Fetch listings on filter or search change (0ms instant cache return on fresh Back/tab return!)
 useEffect(() => {
 const cacheKey = getCacheKey();
 const cachedFeed = unpackCachedFeed(listingsCache.get(cacheKey));
 const isFreshHit = listingsCache.isFresh(cacheKey, 45000);

 if (cachedFeed) {
 setListings(cachedFeed.items);
 setTotalCount(cachedFeed.total);
 setTotalPages(cachedFeed.totalPages);
 setCurrentPage(cachedFeed.currentPage);
 setLoading(false);
 if (isFreshHit) {
 return undefined;
 }
 } else {
 // Immediately swap to shimmer skeletons instead of keeping previous tab cards visibly stale
 setListings([]);
 setLoading(true);
 }

 // Debounce typing so search does not hit the backend on every keystroke
 const delayMs = searchQuery.trim() ? 280 : 0;
 const timer = setTimeout(() => {
 fetchListings(Boolean(cachedFeed), 1, false);
 }, delayMs);

 return () => {
 clearTimeout(timer);
 if (fetchAbortRef.current) {
 fetchAbortRef.current.abort();
 }
 };
 }, [mode, selectedCategory, searchQuery, sortBy, anchorKey, conditionFilter, priceFilter, stateFilter, lgaFilter, specKey, user]);

 const handleSearchSubmit = (e) => {
 e.preventDefault();
 fetchListings(false, 1, false);
 };

 // Ask for GPS once, then measure from it. Returns true when a location is available.
 const requestMyLocation = async () => {
 if (distanceAnchor?.type === 'gps') return true;
 setLocating(true);
 try {
 const coords = await getCurrentLngLat();
 setDistanceAnchor({ type: 'gps', coordinates: coords, label: 'My location' });
 return true;
 } catch {
 showToast(
 areaAnchor
 ? 'Location is off. Measuring from your selected area instead.'
 : 'Turn on location, or pick a State, to filter by distance.',
 'info'
 );
 return false;
 } finally {
 setLocating(false);
 }
 };

 // Pick a radius (number of km) or 'all' for Anywhere
 const handleRadiusChange = async (value) => {
 if (value === 'all') {
 setRadiusKm('all');
 return;
 }
 const km = clampRadiusKm(value);
 if (!km) return;
 if (distanceAnchor || areaAnchor) {
 setRadiusKm(km);
 return;
 }
 if (await requestMyLocation()) setRadiusKm(km);
 };

 // Where the distance is measured from: 'gps' or 'area' (the selected State / LGA)
 const handleAnchorChange = async (kind) => {
 if (kind === 'area') {
 setDistanceAnchor(null);
 return;
 }
 if (kind === 'gps') await requestMyLocation();
 };

 // A radius with nothing to measure from means Anywhere (e.g. the State was cleared)
 useEffect(() => {
 if (radiusActive && !distanceAnchor && !areaAnchor) setRadiusKm('all');
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [radiusActive, distanceAnchor, areaAnchor?.label]);

 const handleResetAll = () => {
 setSearchQuery('');
 setSelectedCategory('All');
 setRadiusKm('all');
 setDistanceAnchor(null);
 setPriceFilter({ min: '', max: '' });
 setConditionFilter('all');
 setStateFilter('');
 setLgaFilter('');
 setSpecFilters({});
 };

 // Filter listings where current logged in user is NOT the seller
 const currentUserId = (user?._id || user?.id)?.toString();
 const displayListings = currentUserId
 ? listings.filter((l) => {
 const sellerId = (l.seller?._id || l.seller?.id || l.seller)?.toString();
 return sellerId !== currentUserId;
 })
 : listings;

 const activeConditionFilter = !hideConditionFilter && conditionFilter !== 'all' ? conditionFilter : 'all';

 const hasActiveFilters =
 (selectedCategory && selectedCategory !== 'All') ||
 searchQuery ||
 priceFilter.min ||
 priceFilter.max ||
 activeConditionFilter !== 'all' ||
 Boolean(effectiveAnchor) ||
 Boolean(stateFilter) ||
 Boolean(lgaFilter) ||
 Object.keys(specFilters).length > 0;

 liveInsertBlockedRef.current = Boolean(hasActiveFilters);

 // Filters a saved search can store (a distance is saved with its anchor point)
 const canSaveSearch = Boolean(
 effectiveAnchor ||
 searchQuery.trim() ||
 (selectedCategory && selectedCategory !== 'All') ||
 stateFilter ||
 lgaFilter ||
 priceFilter.min ||
 priceFilter.max ||
 activeConditionFilter !== 'all' ||
 Object.keys(specFilters).length
 );
 const currentSearchSignature = JSON.stringify([
 mode,
 searchQuery.trim().toLowerCase(),
 selectedCategory,
 stateFilter,
 lgaFilter,
 priceFilter.min,
 priceFilter.max,
 activeConditionFilter,
 specKey,
 anchorKey,
 ]);
 const isCurrentSearchSaved = savedSignature === currentSearchSignature;

 const handleSaveSearch = async () => {
 if (!user) {
 openAuthModal?.('login');
 return;
 }
 if (savingSearch || isCurrentSearchSaved) return;
 setSavingSearch(true);
 try {
 const res = await API.post('/saved-searches', {
 query: searchQuery.trim(),
 filters: {
 mode,
 category: selectedCategory !== 'All' ? selectedCategory : '',
 state: stateFilter,
 lga: lgaFilter,
 minPrice: priceFilter.min,
 maxPrice: priceFilter.max,
 condition: activeConditionFilter !== 'all' ? activeConditionFilter : '',
 specs: mode === 'service' ? {} : specFilters,
 ...(effectiveAnchor
 ? {
 radiusKm: Number(radiusKm),
 near: { coordinates: effectiveAnchor.coordinates, label: effectiveAnchor.label },
 }
 : {}),
 },
 });
 if (res.data?.success) {
 setSavedSignature(currentSearchSignature);
 showToast(
 res.data.duplicate
 ? 'Already saved. Find it in Saved Favorites.'
 : 'Search saved. We will send a notification when something new matches.',
 'success'
 );
 }
 } catch (err) {
 showToast(err.response?.data?.message || 'Could not save this search. Please try again.', 'error');
 } finally {
 setSavingSearch(false);
 }
 };

 const stateLabel = stateFilter ? (stateFilter === 'FCT' ? 'Abuja' : stateFilter) : '';
 const lgaLabel = lgaFilter
 ? getPopularAreas(stateFilter).find((a) => a.lgas.join(',') === lgaFilter)?.label || lgaFilter.split(',').join(', ')
 : '';

 return (
 <PullToRefresh onRefresh={() => fetchListings(true, 1, false, true)}>
 <div className="min-h-screen bg-slate-50 flex flex-col w-full max-w-full overflow-x-clip">
 <SafetyBanner />

 {/* Compact Native Market Header: Mode Switcher + Full-Width Search + Scrollable Category Pills */}
 <section className="bg-white border-b border-slate-200 pt-4 pb-3.5 sm:pt-5 sm:pb-4 px-4 sm:px-6 lg:px-8">
 <div className="max-w-7xl mx-auto space-y-3">
 <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
 {/* Mode Switcher Tabs (Calm unified light-theme active pill with zero jumpy color flashes) */}
 <div className="w-full md:w-auto md:min-w-[360px] max-w-md mx-auto md:mx-0 p-1 bg-slate-100/90 rounded-2xl sm:rounded-full border border-slate-200/90 grid grid-cols-3 gap-1 shrink-0">
 <button
 type="button"
 onClick={() => {
 setMode('second-hand');
 setSelectedCategory('All');
 }}
 className={`flex items-center justify-center gap-1 sm:gap-1.5 py-2 px-1 sm:px-3 rounded-xl sm:rounded-full text-[11px] sm:text-xs font-bold transition whitespace-nowrap cursor-pointer ${
 mode === 'second-hand'
 ? 'bg-white text-brand-600 border border-brand-200/90'
 : 'text-slate-600 hover:text-slate-900 hover:bg-white/60 border border-transparent'
 }`}
 >
 <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${mode === 'second-hand' ? 'text-brand-500' : 'text-slate-400'}`} />
 <span>Second-Hand</span>
 </button>
 <button
 type="button"
 onClick={() => {
 setMode('new');
 setSelectedCategory('All');
 }}
 className={`flex items-center justify-center gap-1 sm:gap-1.5 py-2 px-1 sm:px-3 rounded-xl sm:rounded-full text-[11px] sm:text-xs font-bold transition whitespace-nowrap cursor-pointer ${
 mode === 'new'
 ? 'bg-white text-brand-600 border border-brand-200/90'
 : 'text-slate-600 hover:text-slate-900 hover:bg-white/60 border border-transparent'
 }`}
 >
 <Sparkles className={`w-3.5 h-3.5 shrink-0 ${mode === 'new' ? 'text-brand-500' : 'text-slate-400'}`} />
 <span>Brand-New</span>
 </button>
 <button
 type="button"
 onClick={() => {
 setMode('service');
 setSelectedCategory('All');
 }}
 className={`flex items-center justify-center gap-1 sm:gap-1.5 py-2 px-1 sm:px-3 rounded-xl sm:rounded-full text-[11px] sm:text-xs font-bold transition whitespace-nowrap cursor-pointer ${
 mode === 'service'
 ? 'bg-white text-brand-600 border border-brand-200/90'
 : 'text-slate-600 hover:text-slate-900 hover:bg-white/60 border border-transparent'
 }`}
 >
 <Wrench className={`w-3.5 h-3.5 shrink-0 ${mode === 'service' ? 'text-brand-500' : 'text-slate-400'}`} />
 <span>Services</span>
 </button>
 </div>

 {/* Full-Width Clean Search Bar (Zero Cramped Category Dropdown Inside Input) */}
 <form onSubmit={handleSearchSubmit} className="w-full md:flex-1 md:max-w-2xl">
 <div className="flex items-center bg-slate-50/70 rounded-full border border-slate-300 focus-within:bg-white focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100 transition p-1">
 <Search className="w-4 h-4 text-slate-400 ml-3 mr-2 shrink-0" />
 <input
 type="text"
 placeholder={
 mode === 'service'
 ? 'Search barbers, solar, repairs, tutors...'
 : 'Search phones, laptops, generators, bikes...'
 }
 value={searchQuery}
 onChange={(e) => setSearchQuery(e.target.value)}
 className="w-full min-w-0 bg-transparent border-none focus:outline-none text-xs sm:text-[13px] text-slate-900 placeholder-slate-400 py-1.5"
 />
 {searchQuery && (
 <button
 type="button"
 onClick={() => setSearchQuery('')}
 aria-label="Clear search"
 className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
 >
 <X className="w-4 h-4" />
 </button>
 )}
 <button
 type="submit"
 className="px-4 sm:px-5 py-1.5 sm:py-2 bg-brand-600 hover:bg-brand-700 text-white font-bold text-xs sm:text-sm rounded-full transition shrink-0 cursor-pointer"
 >
 Search
 </button>
 </div>
 </form>
 </div>

 {/* Horizontal 1-Tap Category Pill Strip (Replaces Cramped Select Inside Search Box) */}
 <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 -mx-4 px-4 sm:mx-0 sm:px-0">
 {categories.map((cat) => {
 const active = selectedCategory === cat;
 return (
 <button
 key={cat}
 type="button"
 onClick={() => setSelectedCategory(cat)}
 className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border transition-colors shrink-0 cursor-pointer ${
 active
 ? 'bg-brand-50 text-brand-700 border-brand-300'
 : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:text-slate-900'
 }`}
 >
 {cat === 'All' ? 'All Categories' : cat}
 </button>
 );
 })}
 </div>
 </div>
 </section>

 {/* Main Faceted 2-Column Marketplace Layout */}
 <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 flex-grow w-full">
 <div className="flex gap-8 items-start">
 {/* Left Faceted Filter Sidebar (Desktop lg+) */}
 <aside className="hidden lg:block w-64 xl:w-72 shrink-0 sticky top-20 max-h-[calc(100vh-6rem)]">
 <FilterSidebar
 categories={categories}
 selectedCategory={selectedCategory}
 onSelectCategory={(cat) => setSelectedCategory(cat)}
 mode={mode}
 priceFilter={priceFilter}
 onPriceChange={(newPrice) => setPriceFilter(newPrice)}
 conditionFilter={conditionFilter}
 onConditionChange={(c) => setConditionFilter(c)}
 radiusKm={radiusKm}
 onRadiusChange={handleRadiusChange}
 distanceAnchor={effectiveAnchor}
 gpsActive={distanceAnchor?.type === 'gps'}
 savedPoint={distanceAnchor?.type === 'point' ? distanceAnchor : null}
 areaAnchor={areaAnchor}
 onAnchorChange={handleAnchorChange}
 locating={locating}
 stateFilter={stateFilter}
 onStateChange={handleStateFilterChange}
 lgaFilter={lgaFilter}
 onLgaChange={(v) => setLgaFilter(v)}
 specFilterKeys={specFilterKeys}
 specFilters={specFilters}
 onSpecChange={handleSpecChange}
 hideCondition={hideConditionFilter}
 onResetAll={handleResetAll}
 />
 </aside>

 {/* Right Results Column */}
 <div className="flex-1 min-w-0">
 {/* Top Toolbar: Results count, Mobile Filter trigger, Sort Dropdown & Grid/List View Toggles */}
 <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-4 border-b border-slate-200">
 <div>
 <h2 className="text-lg sm:text-xl font-black text-slate-900 capitalize">
 {selectedCategory && selectedCategory !== 'All' ? selectedCategory : 'Available Listings'}
 </h2>
 <p className="text-xs text-slate-500 mt-0.5">
 {Math.max(totalCount, displayListings.length)}{' '}
 {Math.max(totalCount, displayListings.length) === 1 ? 'result' : 'results'}
 {lgaLabel
 ? ` in ${lgaLabel}`
 : stateLabel
 ? ` in ${stateLabel}`
 : effectiveAnchor
 ? ` within ${radiusKm} km of ${effectiveAnchor.label}`
 : ' in community'}
 </p>
 </div>

 <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap justify-between sm:justify-end">
 {/* Mobile Filter Trigger Button (lg:hidden) */}
 <button
 type="button"
 onClick={() => setMobileFilterDrawerOpen(true)}
 className={`lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
 hasActiveFilters
 ? 'border-brand-300 bg-brand-50 text-brand-700'
 : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
 }`}
 >
 <SlidersHorizontal className="w-3.5 h-3.5" />
 <span>Filters</span>
 {hasActiveFilters && <span className="w-2 h-2 rounded-full bg-brand-500" />}
 </button>

 {/* Sort Dropdown */}
 <select
 value={sortBy}
 onChange={(e) => setSortBy(e.target.value)}
 className="bg-white border border-slate-300 text-xs font-semibold rounded-xl px-2.5 sm:px-3 py-1.5 text-slate-700 focus:outline-none cursor-pointer min-w-0"
 >
 <option value="newest">Sort: Newest</option>
 <option value="price-low">Price: Low to High</option>
 <option value="price-high">Price: High to Low</option>
 <option value="popular">Most Viewed</option>
 </select>

 {/* View Mode Toggles: Grid vs List */}
 <div className="flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200">
 <button
 type="button"
 onClick={() => setViewMode('grid')}
 aria-label="Grid View"
 className={`p-1.5 rounded-lg transition ${
 viewMode === 'grid'
 ? 'bg-white text-slate-900 font-bold'
 : 'text-slate-500 hover:text-slate-800'
 }`}
 title="Grid view"
 >
 <LayoutGrid className="w-4 h-4" />
 </button>
 <button
 type="button"
 onClick={() => setViewMode('list')}
 aria-label="List View"
 className={`p-1.5 rounded-lg transition ${
 viewMode === 'list'
 ? 'bg-white text-slate-900 font-bold'
 : 'text-slate-500 hover:text-slate-800'
 }`}
 title="List view"
 >
 <List className="w-4 h-4" />
 </button>
 </div>
 </div>
 </div>

 {/* Active Filters Strip with (×) quick-remove */}
 {hasActiveFilters && (
 <div className="flex items-center gap-2 pb-4 flex-wrap text-xs">
 <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
 Active:
 </span>
 {searchQuery && (
 <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-800 px-2.5 py-1 rounded-full border border-slate-200 font-medium">
 "{searchQuery}"
 <button
 type="button"
 onClick={() => setSearchQuery('')}
 className="hover:text-slate-950 ml-0.5 font-bold"
 >
 ×
 </button>
 </span>
 )}
 {selectedCategory && selectedCategory !== 'All' && (
 <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-700 px-2.5 py-1 rounded-full border border-slate-200 font-medium">
 Category: {selectedCategory}
 <button
 type="button"
 onClick={() => setSelectedCategory('All')}
 className="hover:text-slate-900 ml-0.5 font-bold"
 >
 ×
 </button>
 </span>
 )}
 {stateFilter && (
 <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-700 px-2.5 py-1 rounded-full border border-slate-200 font-medium">
 {stateLabel}
 <button
 type="button"
 onClick={() => handleStateFilterChange('')}
 aria-label="Clear state"
 className="hover:text-slate-900 ml-0.5 font-bold"
 >
 ×
 </button>
 </span>
 )}
 {lgaFilter && (
 <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-700 px-2.5 py-1 rounded-full border border-slate-200 font-medium">
 {lgaLabel}
 <button
 type="button"
 onClick={() => setLgaFilter('')}
 aria-label="Clear LGA"
 className="hover:text-slate-900 ml-0.5 font-bold"
 >
 ×
 </button>
 </span>
 )}
 {Object.entries(specFilters).map(([k, v]) => (
 <span
 key={k}
 className="inline-flex items-center gap-1 bg-slate-100 text-slate-700 px-2.5 py-1 rounded-full border border-slate-200 font-medium"
 >
 {getSpecLabel(k, mode, selectedCategory)}: {v}
 <button
 type="button"
 onClick={() => handleSpecChange(k, '')}
 aria-label={`Clear ${k}`}
 className="hover:text-slate-900 ml-0.5 font-bold"
 >
 ×
 </button>
 </span>
 ))}
 {effectiveAnchor && (
 <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-700 px-2.5 py-1 rounded-full border border-slate-200 font-medium">
 Within {radiusKm} km of {effectiveAnchor.label}
 <button
 type="button"
 onClick={() => setRadiusKm('all')}
 className="hover:text-slate-900 ml-0.5 font-bold"
 >
 ×
 </button>
 </span>
 )}
 {(priceFilter.min || priceFilter.max) && (
 <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-700 px-2.5 py-1 rounded-full border border-slate-200 font-medium">
 ₦{priceFilter.min || '0'} - ₦{priceFilter.max || 'Any'}
 <button
 type="button"
 onClick={() => setPriceFilter({ min: '', max: '' })}
 className="hover:text-slate-900 ml-0.5 font-bold"
 >
 ×
 </button>
 </span>
 )}
 {activeConditionFilter !== 'all' && (
 <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-700 px-2.5 py-1 rounded-full border border-slate-200 font-medium capitalize">
 {activeConditionFilter.replace('-', ' ')}
 <button
 type="button"
 onClick={() => setConditionFilter('all')}
 className="hover:text-slate-900 ml-0.5 font-bold"
 >
 ×
 </button>
 </span>
 )}
 {canSaveSearch && (
 <button
 type="button"
 onClick={handleSaveSearch}
 disabled={savingSearch}
 className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
 isCurrentSearchSaved
 ? 'bg-brand-50 text-brand-700 border-brand-300'
 : 'bg-white text-slate-700 border-slate-300 hover:border-slate-400'
 }`}
 >
 {isCurrentSearchSaved ? <BookmarkCheck className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
 <span>{isCurrentSearchSaved ? 'Saved' : 'Save search'}</span>
 </button>
 )}
 <button
 type="button"
 onClick={handleResetAll}
 className="text-xs text-rose-600 hover:underline font-bold ml-1 cursor-pointer"
 >
 Reset all
 </button>
 </div>
 )}

 {/* Listings Display: Grid View or List View */}
 {loading && displayListings.length === 0 ? (
 <div
 className={
 viewMode === 'grid'
 ? 'grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4'
 : 'space-y-3'
 }
 >
 {[1, 2, 3, 4, 5, 6].map((n) => (
 <div
 key={n}
 className="h-[268px] sm:h-[304px] bg-white rounded-xl sm:rounded-2xl border border-slate-200 overflow-hidden flex flex-col"
 >
 <div className="w-full h-[154px] sm:h-[182px] obuy-shimmer shrink-0" />
 <div className="p-2.5 sm:p-3 space-y-2 flex-1">
 <div className="h-4 obuy-shimmer rounded w-1/2" />
 <div className="h-3.5 obuy-shimmer rounded w-11/12" />
 <div className="h-3 obuy-shimmer rounded w-2/3" />
 </div>
 </div>
 ))}
 </div>
 ) : displayListings.length > 0 ? (
 <>
 {viewMode === 'grid' ? (
 <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
 {displayListings.map((item) => (
 <ListingCard key={item._id} listing={item} layout="grid" />
 ))}
 </div>
 ) : (
 <div className="space-y-3">
 {displayListings.map((item) => (
 <ListingCard key={item._id} listing={item} layout="list" />
 ))}
 </div>
 )}

 {/* Pagination Footer (Load More past page 1) */}
 <div className="mt-6 flex flex-col items-center justify-center gap-2">
 {currentPage < totalPages ? (
 <button
 type="button"
 onClick={handleLoadMore}
 disabled={loadingMore}
 className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs sm:text-sm font-bold transition-colors cursor-pointer disabled:opacity-50"
 >
 {loadingMore ? (
 <>
 <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
 <span>Loading more listings...</span>
 </>
 ) : (
 <span>
 Load More Listings ({displayListings.length} of {Math.max(totalCount, displayListings.length)})
 </span>
 )}
 </button>
 ) : (
 <p className="text-[11px] font-medium text-slate-400">
 Showing all {displayListings.length}{' '}
 {displayListings.length === 1 ? 'listing' : 'listings'}
 </p>
 )}
 </div>
 </>
 ) : (
 <div className="text-center py-16 bg-white rounded-3xl border border-dashed border-slate-300 p-8 space-y-4 max-w-md mx-auto my-6">
 <div className="w-14 h-14 bg-brand-50 text-brand-600 rounded-2xl flex items-center justify-center mx-auto">
 <AlertCircle className="w-7 h-7" />
 </div>
 <div className="space-y-1">
 <h3 className="font-bold text-slate-900 text-base">No listings found</h3>
 <p className="text-xs text-slate-500 max-w-sm mx-auto">
 No items or services match your current query, category, or radius filter.
 </p>
 </div>
 <div className="flex items-center justify-center gap-2 pt-1 flex-wrap">
 <button
 type="button"
 onClick={handleResetAll}
 className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl cursor-pointer transition"
 >
 Clear All Filters
 </button>
 </div>
 </div>
 )}
 </div>
 </div>
 </main>

 {/* Mobile Draggable Bottom Sheet Filter Drawer */}
 <ResponsiveSheet
 open={mobileFilterDrawerOpen}
 onClose={() => setMobileFilterDrawerOpen(false)}
 title="Filters & Facets"
 showDefaultHeader={false}
 maxWidth="max-w-md"
 bodyClassName="p-0 flex flex-col overflow-hidden"
 >
 <FilterSidebar
 categories={categories}
 selectedCategory={selectedCategory}
 onSelectCategory={(cat) => setSelectedCategory(cat)}
 mode={mode}
 priceFilter={priceFilter}
 onPriceChange={(newPrice) => setPriceFilter(newPrice)}
 conditionFilter={conditionFilter}
 onConditionChange={(c) => setConditionFilter(c)}
 radiusKm={radiusKm}
 onRadiusChange={handleRadiusChange}
 distanceAnchor={effectiveAnchor}
 gpsActive={distanceAnchor?.type === 'gps'}
 savedPoint={distanceAnchor?.type === 'point' ? distanceAnchor : null}
 areaAnchor={areaAnchor}
 onAnchorChange={handleAnchorChange}
 locating={locating}
 stateFilter={stateFilter}
 onStateChange={handleStateFilterChange}
 lgaFilter={lgaFilter}
 onLgaChange={(v) => setLgaFilter(v)}
 specFilterKeys={specFilterKeys}
 specFilters={specFilters}
 onSpecChange={handleSpecChange}
 hideCondition={hideConditionFilter}
 onResetAll={handleResetAll}
 onClose={() => setMobileFilterDrawerOpen(false)}
 totalResults={displayListings.length}
 />
 </ResponsiveSheet>
 </div>
 </PullToRefresh>
 );
}
