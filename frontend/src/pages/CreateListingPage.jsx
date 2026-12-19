import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams, useParams } from 'react-router-dom';
import API, { resolveMediaUrl } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useMode } from '../context/ModeContext';
import { useToast } from '../context/ToastContext';
import {
 listingDetailCache,
 marketListingsCache,
 landingRouteCache,
 profileRouteCache,
} from '../utils/routeCache';
import { formatPrice } from '../utils/format';
import { NIGERIAN_CITY_LIST, NIGERIAN_CITIES as CITY_GAZETTEER } from '../utils/geo';
import {
 CATEGORIES_BY_MODE,
 SPEC_FIELDS,
 normalizeCategory,
 getSpecKeysForCategory,
 getSpecLabel,
 categoryHidesCondition,
} from '../shared/taxonomy';
import { NIGERIA_STATES, AREA_ALIASES, getState, inferStateLga } from '../shared/nigeria';
import ResponsiveSheet from '../components/ResponsiveSheet';
import BulkPostPanel from '../components/BulkPostPanel';
import WizardStepper from '../components/listing/WizardStepper';
import ModeCards from '../components/listing/ModeCards';
import UploadTile from '../components/UploadTile';
import usePhotoUploads from '../hooks/usePhotoUploads';
import {
 Upload,
 X,
 Sparkles,
 MapPin,
 AlertCircle,
 Eye,
 CheckCircle2,
 Star,
 Camera,
 Info,
 ArrowRight,
 ArrowLeft,
 Check,
 Building,
 Landmark,
 Store,
 Shield,
 GraduationCap,
 Truck,
 Loader2,
 LocateFixed,
} from 'lucide-react';

const CONDITION_TIERS = [
 {
 value: 'brand-new',
 label: 'Brand New',
 description: 'Unopened, with original packaging or tags. Never used.',
 },
 {
 value: 'like-new',
 label: 'Like New / Open Box',
 description: 'Flawless cosmetic condition, barely used, 100% operational.',
 },
 {
 value: 'good',
 label: 'Used - Good',
 description: 'Tested and fully working. Shows minor signs of regular use.',
 },
 {
 value: 'fair',
 label: 'Used - Fair',
 description: 'Visible scratches, dents, or aesthetic wear, but functions properly.',
 },
 {
 value: 'for-parts',
 label: 'For Parts / Repair',
 description: 'Has hardware or functional defects. Sold for spare components.',
 },
];

const SAFE_MEETUP_PRESETS = [
 {
 label: 'Shopping Mall / Plaza',
 icon: Building,
 text: 'Busy shopping mall / commercial plaza (main entrance or open car park).',
 },
 {
 label: 'Bank Branch / ATM Forecourt',
 icon: Landmark,
 text: 'Bank branch / ATM foyer (well-lit security camera coverage and parking).',
 },
 {
 label: 'Supermarket Car Park',
 icon: Store,
 text: 'Open supermarket customer car park with security guards and easy vehicle access.',
 },
 {
 label: 'Police Station / Security Post',
 icon: Shield,
 text: 'Designated safe-exchange zone outside local police station or security post.',
 },
 {
 label: 'University Campus Gate',
 icon: GraduationCap,
 text: 'University campus main security gate / open courtyard.',
 },
];

const SINGLE_STEPS = [{ label: 'Item' }, { label: 'Specifics' }, { label: 'Pricing' }];
const SERVICE_STEPS = [{ label: 'Service' }, { label: 'Details' }, { label: 'Rates & Area' }];
const SERVICE_FORMAT_PRESETS = [
 'In-Shop / Studio',
 'Home / Mobile Visits',
 'Shop & Home Visits',
 'Remote / Online',
];
const GOODS_MEETUP_TEXTS = new Set(SAFE_MEETUP_PRESETS.map((p) => p.text));
const BULK_STEPS = [{ label: 'Photos' }, { label: 'Group' }, { label: 'Details & Publish', short: 'Details' }];
const BULK_EDIT_STEPS = [{ label: 'Photos' }, { label: 'Group' }, { label: 'Details & Save', short: 'Details' }];
const NIGERIAN_CITIES = NIGERIAN_CITY_LIST.filter((c) => c !== 'All Locations');

const titleCase = (value) => value.replace(/\b([a-z])/g, (m) => m.toUpperCase());

// Town suggestions for a state: known cities plus common areas from the shared alias list
const townSuggestionsFor = (stateName) => {
 const state = getState(stateName);
 if (!state) return NIGERIAN_CITIES;
 const out = new Set([state.capital]);
 Object.values(CITY_GAZETTEER).forEach((c) => {
 if (getState(c.state)?.name === state.name) out.add(c.city);
 });
 Object.entries(AREA_ALIASES).forEach(([alias, [aliasState]]) => {
 if (aliasState === state.name && alias.length > 2) out.add(titleCase(alias));
 });
 return [...out].slice(0, 40);
};

// Title keyword hints for goods categories (first match wins, so specific rules come first)
const GOODS_KEYWORD_RULES = [
 [/\b(tyres?|tires?|headlamps?|bumper|gearbox|alternator|brake pads?|shock absorbers?)\b/, 'Vehicle Parts'],
 [/\b(iphone|samsung galaxy|tecno|infinix|itel|redmi|xiaomi|pixel|phone|ipad|tablet)\b/, 'Phones & Tablets'],
 [/\b(laptop|macbook|thinkpad|elitebook|desktop|imac|computer)\b/, 'Computers & Laptops'],
 [/\b(bicycle|dumbbells?|treadmill|football|jersey|gym)\b/, 'Sports & Fitness'],
 [/\b(car|toyota|honda|lexus|benz|mercedes|motorcycle|okada|keke|bus)\b/, 'Vehicles'],
 [/\b(self[- ]?contain|mini flat|apartment|duplex|bungalow|shortlet|plot of land)\b/, 'Property'],
 [/\b(tv|television|fridge|freezer|generator|speaker|playstation|ps[45]|xbox|inverter|microwave|blender)\b/, 'Electronics'],
 [/\b(sofa|table|chairs?|bed|mattress|wardrobe|shelf|curtains?)\b/, 'Furniture & Home'],
 [/\b(shirts?|shoes?|sneakers?|dress|hoodie|jeans|handbag|gown|trousers?|ankara)\b/, 'Fashion & Clothing'],
 [/\b(baby|stroller|diapers?|toys?|kids)\b/, 'Babies & Kids'],
 [/\b(perfume|body cream|wig|makeup|lotion)\b/, 'Health & Beauty'],
 [/\b(drill|grinder|welding|spanner|toolbox)\b/, 'Tools & Hardware'],
 [/\b(books?|novel|textbook)\b/, 'Books & Media'],
];

// Legacy generic spec keys kept on save so older listings never lose details
const LEGACY_GOODS_SPEC_KEYS = ['storageRam', 'yearMileage', 'materialSize'];

const lowerFirstKeys = (obj) => {
 const out = {};
 Object.entries(obj || {}).forEach(([k, v]) => {
 if (typeof v === 'string' && v.trim()) out[k.charAt(0).toLowerCase() + k.slice(1)] = v;
 });
 return out;
};

export default function CreateListingPage() {
 const { id: editListingId } = useParams();
 const isEditMode = Boolean(editListingId);
 const { user, openAuthModal } = useAuth();
 const { mode: defaultMode, userLocation } = useMode();
 const { showToast } = useToast();
 const navigate = useNavigate();
 const [searchParams, setSearchParams] = useSearchParams();
 const [loadingEditListing, setLoadingEditListing] = useState(isEditMode);

 // Wizard Step (1: Classification, 2: Photos & Details/Specifics, 3: Pricing/Rates & Location)
 const [step, setStep] = useState(1);
 const [maxStep, setMaxStep] = useState(isEditMode ? 3 : 1);
 const loadedEditKeyRef = useRef(null);
 const originalListingImagesRef = useRef(new Set());

 // Step 1: Classification & Mode
 const initialMode = ['second-hand', 'new', 'service'].includes(defaultMode) ? defaultMode : 'second-hand';
 const [mode, setMode] = useState(initialMode);
 const [title, setTitle] = useState('');
 const [category, setCategory] = useState(CATEGORIES_BY_MODE[initialMode][0]);
 const [categoryTouched, setCategoryTouched] = useState(false);

 // Step 2: Media, Condition & Dynamic Specifics
 const [images, setImages] = useState([]);
 const [uploading, setUploading] = useState(false);
 // Single listing (default) or Bulk post (new listings only)
 const [postMode, setPostMode] = useState(() => (!editListingId && searchParams.get('bulk') === '1' ? 'bulk' : 'single'));
 const [bulkMounted, setBulkMounted] = useState(() => !editListingId && searchParams.get('bulk') === '1');
 // Bulk post wizard steps (1 Photos, 2 Group, 3 Details & Publish) and the batch being edited, if any
 const [bulkStep, setBulkStep] = useState(1);
 const [bulkMaxStep, setBulkMaxStep] = useState(1);
 const [bulkFinished, setBulkFinished] = useState(false);
 const [editBatchId, setEditBatchId] = useState(null);
 const [listingBatchId, setListingBatchId] = useState(null);
 const forceSingleEdit = searchParams.get('single') === '1';
 const [condition, setCondition] = useState(
 initialMode === 'new' ? 'brand-new' : initialMode === 'service' ? 'not-applicable' : 'good'
 );
 const [hasFlaws, setHasFlaws] = useState(false);
 const [flawDescription, setFlawDescription] = useState('');
 const [description, setDescription] = useState('');

 // Service-native details (lean: 1-tap format + optional working hours)
 const [serviceType, setServiceType] = useState('');
 const [availabilityNotes, setAvailabilityNotes] = useState('');
 // Preserves any legacy custom specifics when editing an older service without surfacing goods inputs
 const [legacyServiceSpecs, setLegacyServiceSpecs] = useState({});

 // Goods specs keyed by the shared taxonomy (brand, storage, mileage, bedrooms...)
 const [goodsSpecs, setGoodsSpecs] = useState({});

 // Step 3: Pricing, Negotiation & Safe Meetup / Service Area
 const [price, setPrice] = useState('');
 const [priceType, setPriceType] = useState(() => (initialMode === 'service' ? 'starting-at' : 'fixed'));
 const [priceTypeTouched, setPriceTypeTouched] = useState(false);
 const [acceptsOffers, setAcceptsOffers] = useState(true);
 const [minimumOfferPrice, setMinimumOfferPrice] = useState('');
 const [city, setCity] = useState(
 user?.location?.city ||
 (userLocation.city && userLocation.city !== 'All Locations' ? userLocation.city : 'Benin City')
 );
 const [neighborhood, setNeighborhood] = useState(user?.location?.neighborhood || '');
 // State + LGA (inferred from the town until the seller picks them)
 const [placeState, setPlaceState] = useState(() => inferStateLga({ city }).state || '');
 const [placeLga, setPlaceLga] = useState(() => inferStateLga({ city }).lga || '');
 const [stateTouched, setStateTouched] = useState(false);
 const [lgaTouched, setLgaTouched] = useState(false);
 const [pinnedCoords, setPinnedCoords] = useState(null);
 const [locating, setLocating] = useState(false);
 const [preferredMeetup, setPreferredMeetup] = useState(() =>
 initialMode === 'service' ? '' : SAFE_MEETUP_PRESETS[0].text
 );
 const [allowsDelivery, setAllowsDelivery] = useState(false);
 const [termsAgreed, setTermsAgreed] = useState(false);

 // Form Submission
 const [submitting, setSubmitting] = useState(false);
 const [error, setError] = useState(null);

 // AI Co-Pilot State
 const [aiModalOpen, setAiModalOpen] = useState(false);
 const [aiPrompt, setAiPrompt] = useState('');
 const [aiLoading, setAiLoading] = useState(false);
 const [aiDraftResult, setAiDraftResult] = useState(null);
 const [aiError, setAiError] = useState('');

 const handleGenerateAiDraft = async (customPrompt) => {
 const textToDraft = customPrompt || aiPrompt;
 if (!textToDraft.trim()) return;

 setAiLoading(true);
 setAiError('');
 try {
 const res = await API.post('/ai/draft-listing', {
 prompt: textToDraft,
 mode: mode,
 category: category,
 });

 if (res.data?.success && res.data.draft) {
 setAiDraftResult(res.data.draft);
 } else {
 throw new Error('Failed to generate draft.');
 }
 } catch (err) {
 setAiError(err.response?.data?.message || 'Failed to generate AI listing draft. Please try again.');
 } finally {
 setAiLoading(false);
 }
 };

 const handleApplyAiDraft = () => {
 if (!aiDraftResult) return;
 if (aiDraftResult.title) setTitle(aiDraftResult.title);
 if (aiDraftResult.description) setDescription(aiDraftResult.description);
 if (aiDraftResult.category) {
 if (mode === 'service') {
 if (CATEGORIES_BY_MODE.service.includes(aiDraftResult.category)) {
 setCategory(aiDraftResult.category);
 setCategoryTouched(true);
 }
 } else {
 setCategory(normalizeCategory(mode, aiDraftResult.category));
 setCategoryTouched(true);
 }
 }
 if (aiDraftResult.suggestedPrice !== undefined && aiDraftResult.suggestedPrice !== null && aiDraftResult.suggestedPrice !== '') {
 setPrice(String(aiDraftResult.suggestedPrice));
 }
 if (
 aiDraftResult.priceType &&
 ['fixed', 'negotiable', 'starting-at', 'hourly', 'free'].includes(aiDraftResult.priceType)
 ) {
 setPriceType(aiDraftResult.priceType);
 setPriceTypeTouched(true);
 }

 if (mode === 'service') {
 setCondition('not-applicable');
 if (aiDraftResult.serviceType) setServiceType(String(aiDraftResult.serviceType).trim());
 if (aiDraftResult.availabilityNotes) setAvailabilityNotes(String(aiDraftResult.availabilityNotes).trim());
 if (aiDraftResult.preferredMeetupAdvice) {
 setPreferredMeetup(aiDraftResult.preferredMeetupAdvice);
 }
 } else {
 if (aiDraftResult.condition && aiDraftResult.condition !== 'not-applicable') {
 setCondition(aiDraftResult.condition);
 }
 if (aiDraftResult.flawDescription) {
 setHasFlaws(true);
 setFlawDescription(aiDraftResult.flawDescription);
 }
 if (aiDraftResult.preferredMeetupAdvice) {
 setPreferredMeetup(aiDraftResult.preferredMeetupAdvice);
 }
 if (aiDraftResult.itemSpecifics) {
 const aiSpecs = lowerFirstKeys(aiDraftResult.itemSpecifics);
 setGoodsSpecs((prev) => ({ ...prev, ...aiSpecs }));
 }
 }
 setAiModalOpen(false);
 setAiDraftResult(null);
 setAiPrompt('');
 };

 // Sync category, condition, and sensible defaults when trading mode changes
 const handleModeChange = (newMode) => {
 setMode(newMode);
 setCategory(CATEGORIES_BY_MODE[newMode][0]);
 setCategoryTouched(false);
 if (newMode === 'new') {
 setCondition('brand-new');
 setHasFlaws(false);
 setFlawDescription('');
 } else if (newMode === 'second-hand') {
 setCondition('good');
 } else {
 setCondition('not-applicable');
 setHasFlaws(false);
 setFlawDescription('');
 setAllowsDelivery(false);
 }
 if (!priceTypeTouched) {
 setPriceType(newMode === 'service' ? 'starting-at' : 'fixed');
 }
 if (newMode === 'service' && GOODS_MEETUP_TEXTS.has(preferredMeetup)) {
 setPreferredMeetup('');
 } else if (newMode !== 'service' && !preferredMeetup.trim()) {
 setPreferredMeetup(SAFE_MEETUP_PRESETS[0].text);
 }
 };

 // Hydrate existing listing when editing (/edit/:id)
 useEffect(() => {
 if (!isEditMode || !editListingId) {
 loadedEditKeyRef.current = null;
 originalListingImagesRef.current = new Set();
 setLoadingEditListing(false);
 return undefined;
 }
 if (!user) return undefined;

 const editKey = `${editListingId}:${forceSingleEdit ? 'single' : 'auto'}`;
 if (loadedEditKeyRef.current === editKey) {
 return undefined;
 }

 let cancelled = false;
 const loadExistingListing = async () => {
 setLoadingEditListing(true);
 setError(null);
 try {
 const res = await API.get(`/listings/${editListingId}`);
 if (cancelled) return;
 if (!res.data?.success || !res.data.listing) {
 setError('Could not find this listing to edit.');
 return;
 }

 const existing = res.data.listing;
 const currentUserId = (user?._id || user?.id)?.toString();
 const ownerId = (existing.seller?._id || existing.seller?.id || existing.seller)?.toString();
 if (currentUserId && ownerId && currentUserId !== ownerId && user.role !== 'admin') {
 showToast('You can only edit your own listings.', 'error');
 navigate(`/listing/${editListingId}`, { replace: true });
 return;
 }

 loadedEditKeyRef.current = editKey;
 originalListingImagesRef.current = new Set(
 (Array.isArray(existing.images) ? existing.images : []).map((img) => img?.url).filter(Boolean)
 );

 // Bulk-posted items open the whole batch in the Bulk editor, unless the seller chose "Edit just this item"
 setListingBatchId(existing.bulkBatchId || null);
 if (existing.bulkBatchId && !forceSingleEdit) {
 setEditBatchId(existing.bulkBatchId);
 setPostMode('bulk');
 setBulkMounted(true);
 setBulkFinished(false);
 } else {
 setEditBatchId(null);
 setPostMode('single');
 setMaxStep(3);
 }

 const resolvedMode = ['second-hand', 'new', 'service'].includes(existing.mode)
 ? existing.mode
 : 'second-hand';
 setMode(resolvedMode);
 setTitle(existing.title || '');
 const modeCats = CATEGORIES_BY_MODE[resolvedMode] || CATEGORIES_BY_MODE['second-hand'];
 if (resolvedMode === 'service') {
 setCategory(modeCats.includes(existing.category) ? existing.category : existing.category || modeCats[0]);
 } else {
 setCategory(normalizeCategory(resolvedMode, existing.category));
 }
 setCategoryTouched(true);
 setImages(Array.isArray(existing.images) ? existing.images : []);
 setCondition(
 existing.condition ||
 (resolvedMode === 'new' ? 'brand-new' : resolvedMode === 'service' ? 'not-applicable' : 'good')
 );
 setHasFlaws(
 resolvedMode === 'second-hand' && Boolean(existing.flawDescription && existing.flawDescription.trim())
 );
 setFlawDescription(resolvedMode === 'second-hand' ? existing.flawDescription || '' : '');
 setDescription(existing.description || '');

 const rawSpecs = existing.itemSpecifics || {};
 if (resolvedMode === 'service') {
 setServiceType(existing.serviceType || rawSpecs.serviceScope || rawSpecs.storageRam || '');
 setAvailabilityNotes(existing.availabilityNotes || '');
 setLegacyServiceSpecs(rawSpecs && typeof rawSpecs === 'object' ? rawSpecs : {});
 } else {
 setGoodsSpecs(lowerFirstKeys(rawSpecs));
 }

 setPrice(existing.price !== undefined && existing.price !== null ? String(existing.price) : '');
 setPriceType(existing.priceType || (resolvedMode === 'service' ? 'starting-at' : 'fixed'));
 setPriceTypeTouched(true);
 setAcceptsOffers(existing.acceptsOffers !== false);
 setMinimumOfferPrice(
 existing.minimumOfferPrice && Number(existing.minimumOfferPrice) > 0
 ? String(existing.minimumOfferPrice)
 : ''
 );
 setCity(existing.location?.city || user?.location?.city || 'Benin City');
 setNeighborhood(existing.location?.neighborhood || '');
 {
 const inferred = inferStateLga({
 city: existing.location?.city,
 neighborhood: existing.location?.neighborhood,
 state: existing.state,
 });
 setPlaceState(existing.state || inferred.state || '');
 setPlaceLga(existing.lga || inferred.lga || '');
 setStateTouched(Boolean(existing.state));
 setLgaTouched(Boolean(existing.lga));
 }
 setPreferredMeetup(
 existing.preferredMeetup !== undefined && existing.preferredMeetup !== null
 ? existing.preferredMeetup
 : resolvedMode === 'service'
 ? ''
 : SAFE_MEETUP_PRESETS[0].text
 );
 setAllowsDelivery(resolvedMode !== 'service' && Boolean(existing.allowsDelivery));
 setTermsAgreed(true);
 } catch (err) {
 if (!cancelled) {
 setError(err.response?.data?.message || 'Failed to load listing for editing.');
 }
 } finally {
 if (!cancelled) setLoadingEditListing(false);
 }
 };

 loadExistingListing();
 return () => {
 cancelled = true;
 };
 }, [isEditMode, editListingId, user, navigate, showToast, forceSingleEdit]);

 // Smart Category Keyword Suggestions (Create Mode only, and never overrides manual category clicks)
 useEffect(() => {
 if (isEditMode || categoryTouched) return;
 const t = title.toLowerCase();
 if (mode === 'service') {
 if (t.includes('hair') || t.includes('barber') || t.includes('braid') || t.includes('fade')) {
 setCategory('Barbers & Hair');
 } else if (t.includes('photo') || t.includes('video') || t.includes('shoot')) {
 setCategory('Photography & Video');
 } else if (t.includes('repair') || t.includes('plumb') || t.includes('handy') || t.includes('electri') || t.includes('solar')) {
 setCategory('Home Repair & Handyman');
 } else if (t.includes('tutor') || t.includes('lesson') || t.includes('math')) {
 setCategory('Tutors & Lessons');
 } else if (t.includes('mechanic') || t.includes('car') || t.includes('auto')) {
 setCategory('Auto Detailing & Mechanics');
 }
 } else {
 const rule = GOODS_KEYWORD_RULES.find(([rx]) => rx.test(t));
 if (rule && CATEGORIES_BY_MODE[mode].includes(rule[1])) setCategory(rule[1]);
 }
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [title, mode, categoryTouched]);

 // Scroll to top on step change
 useEffect(() => {
 window.scrollTo({ top: 0, behavior: 'smooth' });
 }, [step]);

 // Web Share Target receiver: wait until the user is signed in before consuming & clearing shared photos
 useEffect(() => {
 if (searchParams.get('shared') !== '1' || !user || typeof caches === 'undefined') return;
 let cancelled = false;

 const consumeSharedPayload = async () => {
 try {
 const cache = await caches.open('obuy-share-target-v1');
 const metaRes = await cache.match('/__shared_meta');
 if (!metaRes) return;

 const meta = await metaRes.json();
 if (cancelled) return;

 if (meta.title && !title) setTitle(String(meta.title).slice(0, 80));
 const combinedText = [meta.text, meta.url].filter(Boolean).join('\n').trim();
 if (combinedText && !description) setDescription(combinedText);

 const fileKeys = Array.isArray(meta.files) ? meta.files : [];
 if (fileKeys.length > 0) {
 const sharedFiles = [];
 for (const key of fileKeys.slice(0, 12)) {
 const fileRes = await cache.match(key);
 if (!fileRes) continue;
 const blob = await fileRes.blob();
 const fileName = decodeURIComponent(fileRes.headers.get('X-File-Name') || 'shared-photo.jpg');
 sharedFiles.push(new File([blob], fileName, { type: blob.type || 'image/jpeg' }));
 }
 if (!cancelled && sharedFiles.length > 0) {
 photoUploads.addFiles(sharedFiles);
 showToast(`Importing ${sharedFiles.length} shared photo${sharedFiles.length > 1 ? 's' : ''} into your listing.`, 'success');
 }
 }

 await caches.delete('obuy-share-target-v1');
 } catch {
 // Non-blocking if share cache was unavailable
 } finally {
 if (!cancelled) {
 setUploading(false);
 setSearchParams({}, { replace: true });
 }
 }
 };

 consumeSharedPayload();
 return () => {
 cancelled = true;
 };
 }, [searchParams, user, setSearchParams, showToast]);

 // Image Upload Handlers (G19: compress in the browser, upload each photo separately with
 // progress, and retry only the ones that fail on a weak network)
 const photoUploads = usePhotoUploads({
 onUploaded: (image, item) => {
 setImages((prev) => [...prev, image].slice(0, 12));
 if (item?.id) photoUploads.remove(item.id);
 },
 });
 const pendingPhotos = photoUploads.items.filter((it) => it.status !== 'done');

 const handleImageUpload = (e) => {
 const files = Array.from(e.target.files || []);
 e.target.value = '';
 if (!files.length) return;
 const room = 12 - images.length - pendingPhotos.length;
 if (room <= 0 || files.length > room) {
 setError('You can upload a maximum of 12 photos per listing.');
 if (room <= 0) return;
 } else {
 setError(null);
 }
 photoUploads.addFiles(files.slice(0, Math.max(0, room)));
 };

 const removeImage = (index) => {
 const target = images[index];
 const nextImages = images.filter((_, i) => i !== index);
 setImages(nextImages);
 if (
 target?.url &&
 !originalListingImagesRef.current.has(target.url) &&
 !nextImages.some((img) => img?.url === target.url)
 ) {
 API.delete('/upload', { data: { urls: [target.url] } }).catch(() => {});
 }
 };

 // Set any photo as the Primary Cover Photo (index 0)
 const setCoverPhoto = (index) => {
 if (index === 0) return;
 setImages((prev) => {
 const copy = [...prev];
 const [target] = copy.splice(index, 1);
 return [target, ...copy];
 });
 };

 const handleGoodsSpecChange = (key, val) => {
 setGoodsSpecs((prev) => ({ ...prev, [key]: val }));
 };

 const goodsSpecKeys = mode === 'service' ? [] : getSpecKeysForCategory(mode, category);
 const hidesCondition = mode !== 'service' && categoryHidesCondition(mode, category);

 // Keep State / LGA in step with the town until the seller picks them by hand
 useEffect(() => {
 const inferred = inferStateLga({ city, neighborhood, state: stateTouched ? placeState : null });
 if (!stateTouched && inferred.state && inferred.state !== placeState) setPlaceState(inferred.state);
 if (!lgaTouched && inferred.state && inferred.state === (stateTouched ? placeState : inferred.state)) {
 setPlaceLga(inferred.lga || '');
 }
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [city, neighborhood]);

 const handleStatePick = (value) => {
 setPlaceState(value);
 setStateTouched(true);
 setPlaceLga('');
 setLgaTouched(false);
 const picked = getState(value);
 if (picked) {
 const cityState = inferStateLga({ city }).state;
 if (!city.trim() || (cityState && cityState !== picked.name)) setCity(picked.capital);
 }
 };

 const handlePinLocation = () => {
 if (pinnedCoords) {
 setPinnedCoords(null);
 return;
 }
 if (!('geolocation' in navigator)) {
 showToast('Location is not available on this device.', 'error');
 return;
 }
 setLocating(true);
 navigator.geolocation.getCurrentPosition(
 (pos) => {
 setPinnedCoords([Number(pos.coords.longitude.toFixed(5)), Number(pos.coords.latitude.toFixed(5))]);
 setLocating(false);
 },
 () => {
 setLocating(false);
 showToast('Could not get your location. Your town is enough.', 'info');
 },
 { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
 );
 };

 const stateOptions = NIGERIA_STATES;
 const lgaOptions = getState(placeState)?.lgas || [];
 const townSuggestions = townSuggestionsFor(placeState);

 // Step 1 validation
 const handleStep1Next = () => {
 if (!title.trim() || title.trim().length < 4) {
 setError('Please provide a descriptive title (at least 4 characters).');
 return;
 }
 setError(null);
 setMaxStep((m) => Math.max(m, 2));
 setStep(2);
 };

 // Step 2 validation
 const handleStep2Next = () => {
 if (!description.trim() || description.trim().length < 10) {
 setError('Please provide a short description (at least 10 characters) explaining your listing.');
 return;
 }
 setError(null);
 setMaxStep((m) => Math.max(m, 3));
 setStep(3);
 };

 // Stepper navigation: jump back freely without losing details, and jump forward to any reached step
 const handleSingleStepSelect = (targetStep) => {
 if (targetStep === step) return;
 if (targetStep < step) {
 setError(null);
 setStep(targetStep);
 return;
 }
 if (!isEditMode && targetStep > maxStep) return;
 if (targetStep >= 2 && (!title.trim() || title.trim().length < 4)) {
 setError('Please provide a descriptive title (at least 4 characters).');
 setStep(1);
 return;
 }
 if (targetStep >= 3 && (!description.trim() || description.trim().length < 10)) {
 setError('Please provide a short description (at least 10 characters) explaining your listing.');
 setStep(2);
 return;
 }
 setError(null);
 setStep(targetStep);
 };

 // Final Form Submission
 const handleSubmit = async (e) => {
 e.preventDefault();
 setError(null);

 if (!title.trim() || title.trim().length < 4) {
 setError('Please provide a descriptive title (at least 4 characters).');
 setStep(1);
 return;
 }

 if (!description.trim() || description.trim().length < 10) {
 setError('Please provide a short description (at least 10 characters) explaining your listing.');
 setStep(2);
 return;
 }

 if (!termsAgreed) {
 setError(
 mode === 'service'
 ? 'Please acknowledge the safe service agreement before publishing.'
 : 'Please acknowledge the safe in-person meetup agreement before publishing.'
 );
 return;
 }

 if (photoUploads.busy) {
 setError('Please wait for your photos to finish uploading.');
 return;
 }

 if (price === '' || isNaN(Number(price)) || Number(price) < 0) {
 setError('Please enter a valid price in Naira (₦0 for free/quote).');
 return;
 }

 if (!city.trim()) {
 setError('Please select or enter your city or town.');
 return;
 }

 setSubmitting(true);

 try {
 // Build clean key-value specifics object. Services use dedicated serviceType + availabilityNotes
 // (keeping any legacy specifics intact when editing older service listings); goods use taxonomy specs.
 const itemSpecifics = {};
 if (mode === 'service') {
 if (isEditMode && legacyServiceSpecs && typeof legacyServiceSpecs === 'object') {
 Object.entries(legacyServiceSpecs).forEach(([k, v]) => {
 if (typeof v === 'string' && v.trim()) itemSpecifics[k] = v.trim();
 });
 }
 } else {
 [...goodsSpecKeys, ...LEGACY_GOODS_SPEC_KEYS].forEach((k) => {
 const v = goodsSpecs[k];
 if (typeof v === 'string' && v.trim()) itemSpecifics[k] = v.trim();
 });
 }

 const payload = {
 mode,
 title: title.trim(),
 description: description.trim(),
 price: Number(price),
 priceType,
 category,
 condition: mode === 'service' || hidesCondition ? 'not-applicable' : mode === 'new' ? 'brand-new' : condition,
 serviceType: mode === 'service' ? serviceType.trim() : '',
 availabilityNotes: mode === 'service' ? availabilityNotes.trim() : '',
 images: images.map((img) => ({ url: img.url })),
 itemSpecifics,
 flawDescription: mode === 'service' || mode === 'new' ? '' : hasFlaws ? flawDescription.trim() : '',
 acceptsOffers,
 minimumOfferPrice: acceptsOffers && minimumOfferPrice ? Number(minimumOfferPrice) : 0,
 allowsDelivery: mode === 'service' ? false : allowsDelivery,
 city: city.trim(),
 neighborhood: neighborhood.trim(),
 state: placeState || undefined,
 lga: placeLga || undefined,
 ...(pinnedCoords ? { coordinates: pinnedCoords } : {}),
 preferredMeetup: preferredMeetup.trim(),
 };

 const res = isEditMode
 ? await API.put(`/listings/${editListingId}`, payload)
 : await API.post('/listings', payload);

 if (res.data?.success && (res.data.listing?._id || editListingId)) {
 const targetId = res.data.listing?._id || editListingId;
 listingDetailCache.delete(targetId);
 marketListingsCache.clear();
 landingRouteCache.clear();
 profileRouteCache.clear();
 const reusedPhoto = Array.isArray(res.data.warnings) && res.data.warnings.includes('reused_photo');
 if (reusedPhoto) {
 // Soft nudge only: the listing is live, we just encourage real photos
 showToast(
 `${isEditMode ? 'Changes saved.' : 'Listing published.'} ${
 res.data.warningMessages?.[0] ||
 'One of your photos looks like a stock or reused image. Real photos of your actual item build trust and sell faster.'
 }`,
 'info',
 { duration: 8000 }
 );
 } else {
 showToast(
 isEditMode ? 'Listing changes saved successfully.' : 'Listing published successfully!',
 'success'
 );
 }
 navigate(`/listing/${targetId}`);
 }
 } catch (err) {
 console.error(isEditMode ? 'Failed to update listing:' : 'Failed to publish listing:', err);
 setError(
 err.response?.data?.message ||
 (isEditMode
 ? 'Failed to update listing. Please try again.'
 : 'Failed to publish listing. Please try again.')
 );
 // Server-side checks (prohibited content, duplicate photo, new-account limit) surface in the top alert
 window.scrollTo({ top: 0, behavior: 'smooth' });
 } finally {
 setSubmitting(false);
 }
 };

 if (loadingEditListing && user) {
 return (
 <div className="min-h-[60vh] bg-slate-50 flex flex-col items-center justify-center p-6 gap-3">
 <Loader2 className="w-7 h-7 text-brand-600 animate-spin" />
 <p className="text-xs font-bold text-slate-500">Loading your listing details...</p>
 </div>
 );
 }

 if (!user) {
 return (
 <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
 <div className="bg-white p-8 rounded-3xl border border-slate-200 max-w-md w-full text-center space-y-4 ">
 <div className="w-12 h-12 bg-brand-50 text-brand-600 rounded-2xl flex items-center justify-center mx-auto">
 <AlertCircle className="w-6 h-6" />
 </div>
 <h2 className="text-xl font-bold text-slate-900">Sign in to Post a Listing</h2>
 <p className="text-xs text-slate-500">
 You need a verified account to create listings and communicate with local buyers and clients.
 </p>
 <div className="flex gap-3 pt-2">
 <button
 onClick={() => openAuthModal('login')}
 className="flex-1 py-2.5 bg-brand-600 text-white rounded-xl text-xs font-semibold hover:bg-brand-700 transition"
 >
 Log In
 </button>
 <button
 onClick={() => openAuthModal('register')}
 className="flex-1 py-2.5 bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold hover:bg-slate-200 transition"
 >
 Create Account
 </button>
 </div>
 </div>
 </div>
 );
 }

 return (
 <div className="min-h-screen bg-slate-50 sm:py-8 sm:px-6 lg:px-8">
 <div className="max-w-7xl mx-auto sm:space-y-6">
 {/* Wizard Top Header (flat edge-to-edge on mobile) */}
 <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white sm:bg-transparent px-4 py-4 sm:px-0 sm:pt-0 sm:pb-3 border-b border-slate-200">
 <div>
 <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
 {isEditMode ? (editBatchId ? 'Edit Batch' : 'Edit Listing') : 'Create a Listing'}
 </h1>
 <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
 {isEditMode
 ? editBatchId
 ? 'Every item from this bulk post in one place. Edit, add or remove items, then save once.'
 : 'Update your price, photos, specifics, or meetup details anytime without losing your chats or views.'
 : postMode === 'bulk'
 ? 'Post many goods at once. Each photo becomes its own listing, shown to buyers as one drop.'
 : 'Publish pre-loved items, factory-sealed goods, or local handwork across Nigeria.'}
 </p>
 {isEditMode && editBatchId && (
 <button
 type="button"
 onClick={() => {
 const next = new URLSearchParams(searchParams);
 next.set('single', '1');
 setSearchParams(next, { replace: true });
 }}
 className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-brand-600 hover:text-brand-700 cursor-pointer"
 >
 Edit just this item
 </button>
 )}
 {isEditMode && !editBatchId && listingBatchId && (
 <button
 type="button"
 onClick={() => {
 const next = new URLSearchParams(searchParams);
 next.delete('single');
 setSearchParams(next, { replace: true });
 }}
 className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-brand-600 hover:text-brand-700 cursor-pointer"
 >
 Edit the whole batch
 </button>
 )}
 {!isEditMode && (
 <div className="mt-3 inline-flex p-0.5 rounded-xl bg-slate-100 sm:bg-slate-200/60 text-xs font-bold" role="tablist" aria-label="Posting mode">
 {[
 ['single', 'Single listing'],
 ['bulk', 'Bulk post'],
 ].map(([value, label]) => (
 <button
 key={value}
 type="button"
 role="tab"
 aria-selected={postMode === value}
 onClick={() => {
 setPostMode(value);
 if (value === 'bulk') setBulkMounted(true);
 setError(null);
 }}
 className={`px-3.5 py-1.5 rounded-lg transition cursor-pointer ${
 postMode === value ? 'bg-white text-slate-900 border border-slate-200' : 'text-slate-500 hover:text-slate-800'
 }`}
 >
 {label}
 </button>
 ))}
 </div>
 )}
 </div>

 {/* Stepper: the same component for Single listing and Bulk post, labels swap with the mode */}
 {postMode === 'bulk' ? (
 bulkFinished && !editBatchId ? (
 <WizardStepper
 steps={BULK_STEPS}
 current={BULK_STEPS.length + 1}
 isReachable={() => false}
 isDone={() => true}
 />
 ) : (
 <WizardStepper
 steps={editBatchId ? BULK_EDIT_STEPS : BULK_STEPS}
 current={bulkStep}
 isReachable={(n) => n <= bulkMaxStep}
 isDone={(n) => n < bulkMaxStep}
 onSelect={(n) => {
 setBulkStep(n);
 window.scrollTo({ top: 0, behavior: 'smooth' });
 }}
 />
 )
 ) : (
 <WizardStepper
 steps={mode === 'service' ? SERVICE_STEPS : SINGLE_STEPS}
 current={step}
 isReachable={(n) => isEditMode || n <= maxStep}
 isDone={(n) => (isEditMode ? n !== step : n < maxStep)}
 onSelect={handleSingleStepSelect}
 />
 )}
 </div>

 {(!isEditMode || postMode === 'single') && (
 <div className={postMode === 'single' ? '' : 'hidden'}>
 {/* Global Error Alert */}
 {error && (
 <div className="mx-4 sm:mx-0 mt-3 sm:mt-0 p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center gap-2.5">
 <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
 <span className="font-semibold">{error}</span>
 </div>
 )}

 <div className="grid grid-cols-1 lg:grid-cols-12 sm:gap-8 items-start">
 {/* Main Wizard Form (8 Columns) */}
 <div className="lg:col-span-8 sm:space-y-5">
 {/* ================= STEP 1: ITEM / SERVICE & CLASSIFICATION ================= */}
 {step === 1 && (
 <div className="space-y-0 sm:space-y-5 animate-in fade-in duration-200">
 {/* AI Listing Wizard Co-Pilot Banner (Soft Light Theme - Zero Black) */}
 <div className="px-4 py-4 sm:p-5 sm:rounded-2xl bg-brand-50/60 border-b sm:border border-brand-100 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
 <div className="flex items-center gap-3">
 <div className="w-10 h-10 rounded-2xl bg-brand-100 text-brand-600 flex items-center justify-center shrink-0">
 <Sparkles className="w-5 h-5 text-brand-600" />
 </div>
 <div>
 <div className="flex items-center gap-2">
 <h3 className="text-xs font-bold text-slate-900">
 {mode === 'service'
 ? 'Want AI to draft this service for you?'
 : 'Want AI to draft this listing for you?'}
 </h3>
 <span className="px-2 py-0.5 rounded-full bg-brand-100 text-brand-700 text-[10px] font-black uppercase tracking-wider">
 oBuy AI
 </span>
 </div>
 <p className="text-[11px] text-slate-500 mt-0.5">
 {mode === 'service'
 ? 'Describe the service you offer or paste rough notes. AI will write your title, description, service format, and suggested Nigerian rate.'
 : 'Describe what you are selling or paste rough notes. AI will write your title, description, and calculate realistic Nigerian market pricing.'}
 </p>
 </div>
 </div>

 <button
 type="button"
 onClick={() => setAiModalOpen(true)}
 className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-white hover:bg-brand-50 text-brand-700 border border-brand-200 font-bold text-xs flex items-center justify-center gap-2 transition shrink-0 cursor-pointer"
 >
 <Sparkles className="w-3.5 h-3.5 text-brand-500" />
 <span>Launch AI Co-Pilot</span>
 </button>
 </div>
 {/* 1.1 Trading Mode Selection */}
 <div className="bg-white border-b sm:border border-slate-200 sm:rounded-2xl px-4 py-5 sm:p-6 space-y-3">
 <div className="flex items-center justify-between">
 <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
 Trading Mode
 </label>
 <span className="text-[11px] text-slate-500 font-medium">Choose how you want to list</span>
 </div>

 <ModeCards value={mode} onChange={handleModeChange} />
 </div>

 {/* 1.2 Title Input with Live Length Indicator */}
 <div className="bg-white border-b sm:border border-slate-200 sm:rounded-2xl px-4 py-5 sm:p-6 space-y-4">
 <div className="flex items-center justify-between">
 <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
 {mode === 'service' ? 'Service Title' : 'Listing Title'} <span className="text-rose-500">*</span>
 </label>
 <div className="flex items-center gap-2">
 <span
 className={`text-xs font-bold px-2 py-0.5 rounded-md ${
 title.length >= 20 && title.length <= 80
 ? 'bg-emerald-50 text-emerald-700'
 : title.length > 0
 ? 'bg-amber-50 text-amber-700'
 : 'text-slate-400'
 }`}
 >
 {title.length}/80 characters
 </span>
 </div>
 </div>

 <input
 type="text"
 value={title}
 onChange={(e) => setTitle(e.target.value)}
 placeholder={
 mode === 'service'
 ? 'e.g., Professional Fade Haircut & Beard Grooming in Benin'
 : 'e.g., Apple iPhone 14 Pro Max 256GB Deep Purple Unlocked'
 }
 maxLength={80}
 className="w-full text-xs sm:text-sm font-medium border border-slate-300 rounded-2xl p-4 focus:outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100 transition"
 />

 <div className="p-3 bg-slate-50 border border-slate-200/90 rounded-2xl flex items-start gap-2.5 text-xs text-slate-600">
 <Info className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" />
 <p className="leading-relaxed">
 {mode === 'service' ? (
 <>
 <strong>Service Title Best Practice:</strong> State the exact skill, specialty, and area (e.g. &ldquo;Home AC Servicing &amp; Gas Refill in Lekki&rdquo;). Avoid vague titles like &ldquo;Available for work&rdquo;.
 </>
 ) : (
 <>
 <strong>oBuy Title Best Practice:</strong> Include brand, model, key technical specs, and color. Avoid vague titles like &ldquo;Used phone for sale&rdquo;.
 </>
 )}
 </p>
 </div>
 </div>

 {/* 1.3 Category Picker */}
 <div className="bg-white border-b sm:border border-slate-200 sm:rounded-2xl px-4 py-5 sm:p-6 space-y-3">
 <div className="flex items-center justify-between">
 <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
 Category <span className="text-rose-500">*</span>
 </label>
 <span className="text-[11px] text-brand-600 font-semibold">
 Selected: {category}
 </span>
 </div>

 <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 pt-1">
 {CATEGORIES_BY_MODE[mode].map((catName) => {
 const isSelected = category === catName;
 return (
 <button
 key={catName}
 type="button"
 onClick={() => {
 setCategory(catName);
 setCategoryTouched(true);
 }}
 className={`px-3 py-2.5 rounded-xl text-xs font-bold transition text-left cursor-pointer border ${
 isSelected
 ? 'bg-brand-600 text-white border-brand-600 '
 : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border-slate-200/80'
 }`}
 >
 <span className="line-clamp-1">{catName}</span>
 </button>
 );
 })}
 </div>
 </div>

 {/* Step 1 Actions */}
 <div className="flex justify-end px-4 py-4 sm:px-0 sm:pt-2">
 <button
 type="button"
 onClick={handleStep1Next}
 className="px-8 py-3.5 bg-brand-600 hover:bg-brand-700 text-white font-bold text-sm rounded-2xl transition inline-flex items-center gap-2 cursor-pointer active:scale-95"
 >
 <span>{mode === 'service' ? 'Continue to Photos & Details' : 'Continue to Photos & Specifics'}</span>
 <ArrowRight className="w-4 h-4" />
 </button>
 </div>
 </div>
 )}

 {/* ================= STEP 2: PHOTOS & SPECIFICS / SERVICE DETAILS ================= */}
 {step === 2 && (
 <div className="space-y-0 sm:space-y-5 animate-in fade-in duration-200">
 {/* 2.1 Multi-Photo Drag & Drop Gallery */}
 <div className="bg-white border-b sm:border border-slate-200 sm:rounded-2xl px-4 py-5 sm:p-6 space-y-4">
 <div className="flex items-start justify-between gap-3">
 <div className="min-w-0 flex-1">
 <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
 {mode === 'service' ? `Work & Portfolio Photos (${images.length}/12)` : `Listing Photos (${images.length}/12)`}
 </label>
 <p className="text-[11px] text-slate-500 mt-0.5">
 First photo will be your primary search cover image. Click any photo to make it cover.
 </p>
 </div>
 {images.length > 0 && (
 <span className="inline-flex items-center shrink-0 whitespace-nowrap text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
 {images.length} added
 </span>
 )}
 </div>

 <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">
 {images.map((img, index) => {
 const isCover = index === 0;
 return (
 <div
 key={index}
 className={`relative aspect-square rounded-2xl overflow-hidden border-2 transition group ${
 isCover ? 'border-brand-600 ring-2 ring-brand-100' : 'border-slate-200 hover:border-slate-300'
 }`}
 >
 <img src={resolveMediaUrl(img.url)} alt="" className="w-full h-full object-cover" />

 {/* Cover Badge or Set-as-Cover Button */}
 {isCover ? (
 <span className="absolute top-1.5 left-1.5 bg-brand-600 text-white text-[9px] font-black px-1.5 py-0.5 rounded-md flex items-center gap-1">
 <Star className="w-2.5 h-2.5 fill-white" />
 Cover
 </span>
 ) : (
 <button
 type="button"
 onClick={() => setCoverPhoto(index)}
 title="Make this the Cover Photo"
 className="absolute top-1.5 left-1.5 bg-slate-900/80 hover:bg-brand-600 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-md transition opacity-0 group-hover:opacity-100 flex items-center gap-1 cursor-pointer"
 >
 <Star className="w-2.5 h-2.5" />
 Set Cover
 </button>
 )}

 {/* Delete Photo Button */}
 <button
 type="button"
 onClick={() => removeImage(index)}
 title="Remove photo"
 className="absolute top-1.5 right-1.5 p-1 bg-slate-900/80 hover:bg-rose-600 text-white rounded-full transition cursor-pointer"
 >
 <X className="w-3 h-3" />
 </button>
 </div>
 );
 })}

 {/* Photos still compressing / uploading, or waiting for a retry */}
 {pendingPhotos.map((item) => (
 <UploadTile key={item.id} item={item} onRetry={photoUploads.retry} onRemove={photoUploads.remove} />
 ))}

 {/* Add More Photos Dropzone */}
 {images.length + pendingPhotos.length < 12 && (
 <label className="aspect-square rounded-2xl border-2 border-dashed border-slate-300 hover:border-brand-500 flex flex-col items-center justify-center cursor-pointer transition bg-slate-50 hover:bg-brand-50/40 p-2 text-center group">
 <input
 type="file"
 accept="image/*"
 multiple
 onChange={handleImageUpload}
 className="hidden"
 />
 <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 group-hover:border-brand-300 group-hover:text-brand-600 text-slate-400 flex items-center justify-center mb-1 transition ">
 <Upload className="w-4 h-4" />
 </div>
 <span className="text-[10px] text-slate-600 font-bold">
 {uploading || photoUploads.busy ? 'Add more' : 'Add Photos'}
 </span>
 <span className="text-[9px] text-slate-400 mt-0.5">Up to 12</span>
 </label>
 )}
 </div>

 <div className="p-3 bg-emerald-50/80 border border-emerald-200/80 rounded-2xl text-[11px] text-emerald-900 leading-relaxed flex items-start gap-2">
 <Camera className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
 <span>
 {mode === 'service' ? (
 <>
 <strong>Portfolio Tip:</strong> Share real photos of completed jobs, your workshop/studio, or your equipment to build trust with clients.
 </>
 ) : (
 <>
 <strong>Photo Tip:</strong> Take clear photos in natural daylight. Photograph all sides, ports, labels, and cosmetic flaws to build trust with buyers.
 </>
 )}
 </span>
 </div>
 </div>

 {/* 2.2 Condition Grading (Second-Hand uses graded tiers; Brand-New is always factory-sealed) */}
 {mode === 'new' && !hidesCondition && (
 <div className="bg-white border-b sm:border border-slate-200 sm:rounded-2xl px-4 py-4 sm:p-5 flex items-center justify-between gap-3">
 <div className="flex items-center gap-3 min-w-0">
 <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
 <Sparkles className="w-4 h-4" />
 </div>
 <div className="min-w-0">
 <span className="block text-xs font-bold text-slate-900">Brand New (Factory Sealed)</span>
 <span className="block text-[11px] text-slate-500">
 Unopened, unused, with original packaging or tags.
 </span>
 </div>
 </div>
 <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold shrink-0">
 Brand New
 </span>
 </div>
 )}

 {mode === 'second-hand' && !hidesCondition && (
 <div className="bg-white border-b sm:border border-slate-200 sm:rounded-2xl px-4 py-5 sm:p-6 space-y-4">
 <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
 Item Condition <span className="text-rose-500">*</span>
 </label>

 <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
 {CONDITION_TIERS.filter(
 (tier) => tier.value !== 'brand-new' || (isEditMode && condition === 'brand-new')
 ).map((tier) => {
 const isSelected = condition === tier.value;
 return (
 <button
 key={tier.value}
 type="button"
 onClick={() => setCondition(tier.value)}
 className={`p-3.5 rounded-2xl border text-left transition cursor-pointer ${
 isSelected
 ? 'border-brand-600 bg-brand-50/50 ring-1 ring-brand-200'
 : 'border-slate-200 hover:border-slate-300 bg-white'
 }`}
 >
 <div className="flex items-center justify-between mb-1">
 <span className="font-bold text-xs text-slate-900">{tier.label}</span>
 {isSelected && <Check className="w-3.5 h-3.5 text-brand-600 stroke-[3]" />}
 </div>
 <p className="text-[11px] text-slate-500 leading-relaxed">
 {tier.description}
 </p>
 </button>
 );
 })}
 </div>

 {/* Flaw Disclosure Section */}
 <div className="pt-3 border-t border-slate-100 space-y-2.5">
 <div className="flex items-center gap-2">
 <input
 type="checkbox"
 id="flawsToggle"
 checked={hasFlaws}
 onChange={(e) => setHasFlaws(e.target.checked)}
 className="w-4 h-4 text-brand-600 rounded border-slate-300 focus:ring-brand-500 cursor-pointer"
 />
 <label htmlFor="flawsToggle" className="text-xs font-bold text-slate-800 cursor-pointer">
 This item has cosmetic or functional flaws (scratches, dents, battery wear, missing accessories)
 </label>
 </div>

 {hasFlaws && (
 <textarea
 rows={2}
 value={flawDescription}
 onChange={(e) => setFlawDescription(e.target.value)}
 placeholder="Describe the flaws honestly (e.g. Minor scratches on back glass, battery health at 84%, comes without original charger)..."
 className="w-full text-xs sm:text-sm border border-slate-300 rounded-xl p-3 focus:outline-none focus:border-brand-600"
 />
 )}
 </div>
 </div>
 )}

 {/* 2.3 Service Format & Availability (Services) OR Category Specifics (Goods) */}
 {mode === 'service' ? (
 <div className="bg-white border-b sm:border border-slate-200 sm:rounded-2xl px-4 py-5 sm:p-6 space-y-4">
 <div className="flex items-center justify-between gap-2">
 <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
 How You Deliver This Service
 </label>
 <span className="text-[11px] text-slate-400">Optional</span>
 </div>

 <div className="flex flex-wrap gap-2">
 {SERVICE_FORMAT_PRESETS.map((preset) => {
 const isSelected = serviceType === preset;
 return (
 <button
 key={preset}
 type="button"
 onClick={() => setServiceType(isSelected ? '' : preset)}
 className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer border ${
 isSelected
 ? 'bg-brand-600 text-white border-brand-600'
 : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border-slate-200'
 }`}
 >
 {preset}
 </button>
 );
 })}
 </div>

 <div>
 <label htmlFor="service-availability" className="block text-xs font-semibold text-slate-700 mb-1">
 Working Hours / Availability <span className="font-normal text-slate-400">(optional)</span>
 </label>
 <input
 id="service-availability"
 type="text"
 value={availabilityNotes}
 maxLength={160}
 onChange={(e) => setAvailabilityNotes(e.target.value)}
 placeholder="e.g., Mon–Sat, 9am–6pm (Same-day bookings available)"
 className="w-full text-xs sm:text-sm border border-slate-300 rounded-xl p-3 focus:outline-none focus:border-brand-600"
 />
 </div>
 </div>
 ) : goodsSpecKeys.length > 0 ? (
 <div className="bg-white border-b sm:border border-slate-200 sm:rounded-2xl px-4 py-5 sm:p-6 space-y-4">
 <div className="flex items-center justify-between gap-3">
 <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
 Item Specifics
 </label>
 <span className="text-[11px] text-slate-400 text-right">Optional. Buyers filter by these.</span>
 </div>

 <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
 {goodsSpecKeys.map((key) => {
 const field = SPEC_FIELDS[key] || { type: 'text' };
 const label = getSpecLabel(key, mode, category);
 const value = goodsSpecs[key] || '';
 return (
 <div key={key}>
 <label htmlFor={`spec-${key}`} className="block text-xs font-semibold text-slate-700 mb-1">
 {label}
 </label>
 {field.type === 'select' ? (
 <select
 id={`spec-${key}`}
 value={field.options.includes(value) ? value : ''}
 onChange={(e) => handleGoodsSpecChange(key, e.target.value)}
 className={`w-full text-xs sm:text-sm border border-slate-300 rounded-xl p-3 bg-white focus:outline-none focus:border-brand-600 cursor-pointer ${
 value ? 'text-slate-900' : 'text-slate-400'
 }`}
 >
 <option value="">Select</option>
 {field.options.map((opt) => (
 <option key={opt} value={opt} className="text-slate-900">
 {opt}
 </option>
 ))}
 </select>
 ) : (
 <input
 id={`spec-${key}`}
 type="text"
 inputMode={field.inputMode || 'text'}
 value={value}
 maxLength={80}
 onChange={(e) => handleGoodsSpecChange(key, e.target.value)}
 placeholder={field.placeholder || ''}
 className="w-full text-xs sm:text-sm border border-slate-300 rounded-xl p-3 focus:outline-none focus:border-brand-600"
 />
 )}
 </div>
 );
 })}
 </div>
 </div>
 ) : null}

 {/* 2.4 Detailed Description */}
 <div className="bg-white border-b sm:border border-slate-200 sm:rounded-2xl px-4 py-5 sm:p-6 space-y-3">
 <div className="flex items-center justify-between">
 <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
 {mode === 'service' ? 'Service Description' : 'Detailed Description'} <span className="text-rose-500">*</span>
 </label>
 <span className="text-[11px] text-slate-400">{description.length} characters</span>
 </div>

 <textarea
 rows={5}
 value={description}
 onChange={(e) => setDescription(e.target.value)}
 placeholder={
 mode === 'service'
 ? 'Describe what your service includes, typical turnaround time, whether tools or materials are included, and any booking notes...'
 : 'Describe the item in detail. Mention usage duration, reason for selling, what is included in the box, and any accessories...'
 }
 className="w-full text-xs sm:text-sm border border-slate-300 rounded-2xl p-4 focus:outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100 transition"
 />
 </div>

 {/* Step 2 Actions */}
 <div className="flex items-center justify-between px-4 py-4 sm:px-0 sm:pt-2 gap-2">
 <button
 type="button"
 onClick={() => setStep(1)}
 className="px-6 py-3 border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold text-xs sm:text-sm rounded-2xl transition inline-flex items-center gap-2 cursor-pointer"
 >
 <ArrowLeft className="w-4 h-4" />
 <span>{mode === 'service' ? 'Back to Service' : 'Back to Item'}</span>
 </button>

 <button
 type="button"
 onClick={handleStep2Next}
 className="px-8 py-3.5 bg-brand-600 hover:bg-brand-700 text-white font-bold text-sm rounded-2xl transition inline-flex items-center gap-2 cursor-pointer active:scale-95"
 >
 <span>{mode === 'service' ? 'Continue to Rates & Area' : 'Continue to Pricing & Meetup'}</span>
 <ArrowRight className="w-4 h-4" />
 </button>
 </div>
 </div>
 )}

 {/* ================= STEP 3: PRICING / RATES & LOCATION ================= */}
 {step === 3 && (
 <form onSubmit={handleSubmit} className="space-y-0 sm:space-y-5 animate-in fade-in duration-200">
 {/* 3.1 Price & Format */}
 <div className="bg-white border-b sm:border border-slate-200 sm:rounded-2xl px-4 py-5 sm:p-6 space-y-4">
 <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
 {mode === 'service' ? 'Rates & Pricing Format' : 'Pricing & Format'} <span className="text-rose-500">*</span>
 </label>

 <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
 <div>
 <label className="block text-xs font-semibold text-slate-700 mb-1">
 {mode === 'service' ? 'Starting Rate / Price (in Nigerian Naira ₦)' : 'Price (in Nigerian Naira ₦)'}
 </label>
 <div className="relative">
 <span className="absolute left-4 top-1/2 -translate-y-1/2 font-bold text-slate-500 text-sm">
 ₦
 </span>
 <input
 type="number"
 min="0"
 step="any"
 value={price}
 onChange={(e) => setPrice(e.target.value)}
 placeholder={mode === 'service' ? 'e.g., 15000 (0 for Free Quote)' : 'e.g., 45000 (0 for Free)'}
 required
 className="w-full pl-8 pr-4 py-3.5 text-sm font-bold border border-slate-300 rounded-2xl focus:outline-none focus:border-brand-600"
 />
 </div>
 {price !== '' && !isNaN(Number(price)) && (
 <p className="text-[11px] font-bold text-emerald-600 mt-1 pl-1">
 Displays as: {formatPrice(Number(price), priceType)}
 </p>
 )}
 </div>

 <div>
 <label className="block text-xs font-semibold text-slate-700 mb-1">
 {mode === 'service' ? 'Rate Structure' : 'Price Structure'}
 </label>
 <select
 value={priceType}
 onChange={(e) => {
 setPriceType(e.target.value);
 setPriceTypeTouched(true);
 }}
 className="w-full py-3.5 px-4 text-xs sm:text-sm border border-slate-300 rounded-2xl bg-white focus:outline-none cursor-pointer"
 >
 {mode === 'service' ? (
 <>
 <option value="starting-at">Starting At (Base Rate)</option>
 <option value="fixed">Fixed Rate</option>
 <option value="hourly">Hourly Rate</option>
 <option value="negotiable">Negotiable</option>
 <option value="free">Free / Quote on Request</option>
 </>
 ) : (
 <>
 <option value="fixed">Fixed Price</option>
 <option value="negotiable">Negotiable</option>
 <option value="starting-at">Starting At (Base Rate)</option>
 <option value="hourly">Hourly Rate</option>
 <option value="free">Free / Quote</option>
 </>
 )}
 </select>
 </div>
 </div>

 {/* 3.2 Negotiation / Offers Toggle */}
 <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
 <div className="flex items-center justify-between">
 <div>
 <span className="text-xs font-bold text-slate-900 block">
 {mode === 'service'
 ? 'Accept Price Offers / Quotes from Clients'
 : 'Accept Price Offers from Buyers'}
 </span>
 <span className="text-[11px] text-slate-500">
 {mode === 'service'
 ? 'Let clients propose a budget for custom jobs directly in chat.'
 : 'Recommended. Listings that accept offers sell 2.5x faster.'}
 </span>
 </div>
 <input
 type="checkbox"
 checked={acceptsOffers}
 onChange={(e) => setAcceptsOffers(e.target.checked)}
 className="w-5 h-5 text-brand-600 rounded border-slate-300 focus:ring-brand-500 cursor-pointer"
 />
 </div>

 {acceptsOffers && (
 <div className="pt-2 border-t border-slate-200/80">
 <label className="block text-[11px] font-semibold text-slate-700 mb-1">
 Minimum Acceptable Offer (Optional Auto-Decline)
 </label>
 <div className="relative max-w-xs">
 <span className="absolute left-3 top-1/2 -translate-y-1/2 font-bold text-slate-500 text-xs">
 ₦
 </span>
 <input
 type="number"
 min="0"
 value={minimumOfferPrice}
 onChange={(e) => setMinimumOfferPrice(e.target.value)}
 placeholder="e.g. 35000 (Auto-decline lower)"
 className="w-full pl-7 pr-3 py-2 text-xs border border-slate-300 rounded-xl focus:outline-none focus:border-brand-600"
 />
 </div>
 <span className="text-[10px] text-slate-400 mt-1 block">
 Offers lower than this amount are filtered out so you don't get spammed.
 </span>
 </div>
 )}
 </div>
 </div>

 {/* 3.3 Location & Safe Meetup / Service Area */}
 <div className="bg-white border-b sm:border border-slate-200 sm:rounded-2xl px-4 py-5 sm:p-6 space-y-4">
 <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
 {mode === 'service' ? 'Service Location & Coverage Area' : 'Location & Safe Meetup Guidance'}{' '}
 <span className="text-rose-500">*</span>
 </label>

 <div className="grid grid-cols-2 gap-3 sm:gap-4">
 <div>
 <label htmlFor="place-state" className="block text-xs font-semibold text-slate-700 mb-1">
 State
 </label>
 <select
 id="place-state"
 value={placeState}
 onChange={(e) => handleStatePick(e.target.value)}
 className={`w-full text-xs sm:text-sm border border-slate-300 rounded-xl p-3 bg-white focus:outline-none focus:border-brand-600 cursor-pointer ${
 placeState ? 'text-slate-900' : 'text-slate-400'
 }`}
 >
 <option value="">Select state</option>
 {stateOptions.map((st) => (
 <option key={st.name} value={st.name} className="text-slate-900">
 {st.label}
 </option>
 ))}
 </select>
 </div>

 <div>
 <label htmlFor="place-lga" className="block text-xs font-semibold text-slate-700 mb-1">
 LGA
 </label>
 <select
 id="place-lga"
 value={lgaOptions.includes(placeLga) ? placeLga : ''}
 onChange={(e) => {
 setPlaceLga(e.target.value);
 setLgaTouched(true);
 }}
 disabled={!placeState}
 className={`w-full text-xs sm:text-sm border border-slate-300 rounded-xl p-3 bg-white focus:outline-none focus:border-brand-600 cursor-pointer disabled:bg-slate-50 disabled:cursor-not-allowed ${
 placeLga ? 'text-slate-900' : 'text-slate-400'
 }`}
 >
 <option value="">{placeState ? 'Select LGA' : 'Pick a state first'}</option>
 {lgaOptions.map((name) => (
 <option key={name} value={name} className="text-slate-900">
 {name}
 </option>
 ))}
 </select>
 </div>

 <div>
 <label htmlFor="place-city" className="block text-xs font-semibold text-slate-700 mb-1">
 Town / City
 </label>
 <input
 id="place-city"
 type="text"
 list="place-city-options"
 value={city}
 maxLength={80}
 onChange={(e) => setCity(e.target.value)}
 placeholder="e.g. Benin City"
 className="w-full text-xs sm:text-sm border border-slate-300 rounded-xl p-3 focus:outline-none focus:border-brand-600"
 />
 <datalist id="place-city-options">
 {townSuggestions.map((c) => (
 <option key={c} value={c} />
 ))}
 </datalist>
 </div>

 <div>
 <label htmlFor="place-area" className="block text-xs font-semibold text-slate-700 mb-1">
 Area / Neighbourhood
 </label>
 <input
 id="place-area"
 type="text"
 value={neighborhood}
 maxLength={80}
 onChange={(e) => setNeighborhood(e.target.value)}
 placeholder="e.g. Ugbowo, Campus Gate"
 className="w-full text-xs sm:text-sm border border-slate-300 rounded-xl p-3 focus:outline-none focus:border-brand-600"
 />
 </div>
 </div>

 <button
 type="button"
 onClick={handlePinLocation}
 disabled={locating}
 className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1.5 rounded-lg border transition cursor-pointer disabled:opacity-60 ${
 pinnedCoords
 ? 'bg-brand-50 text-brand-700 border-brand-300'
 : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
 }`}
 >
 {locating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LocateFixed className="w-3.5 h-3.5" />}
 <span>
 {pinnedCoords ? 'Exact distance on. Tap to remove' : 'Use my location for exact distance (optional)'}
 </span>
 </button>

 {mode === 'service' ? (
 /* Lean single optional landmark / coverage-area note for Services */
 <div className="space-y-1.5 pt-1">
 <label htmlFor="service-area-note" className="block text-xs font-semibold text-slate-700">
 Shop Landmark or Coverage Areas <span className="font-normal text-slate-400">(optional)</span>
 </label>
 <input
 id="service-area-note"
 type="text"
 value={preferredMeetup}
 maxLength={160}
 onChange={(e) => setPreferredMeetup(e.target.value)}
 placeholder="e.g., Opposite UNIBEN Main Gate; home visits across Ugbowo & GRA"
 className="w-full text-xs sm:text-sm border border-slate-300 rounded-xl p-3 focus:outline-none focus:border-brand-600"
 />
 </div>
 ) : (
 <>
 {/* One-Click Safe Meetup Spot Chips (Physical Goods) */}
 <div className="space-y-2 pt-1">
 <label className="block text-xs font-semibold text-slate-700">
 Recommended Safe Public Meetup Points:
 </label>
 <div className="flex flex-wrap gap-2">
 {SAFE_MEETUP_PRESETS.map((preset) => {
 const IconComponent = preset.icon;
 const isSelected = preferredMeetup === preset.text;
 return (
 <button
 key={preset.label}
 type="button"
 onClick={() => setPreferredMeetup(preset.text)}
 className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition cursor-pointer border ${
 isSelected
 ? 'bg-brand-50 border-brand-500 text-brand-700 '
 : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
 }`}
 >
 <IconComponent className="w-3.5 h-3.5 text-brand-600" />
 <span>{preset.label}</span>
 </button>
 );
 })}
 </div>

 <input
 type="text"
 value={preferredMeetup}
 onChange={(e) => setPreferredMeetup(e.target.value)}
 placeholder="Custom meetup point or notes..."
 className="w-full text-xs sm:text-sm border border-slate-300 rounded-xl p-3 focus:outline-none mt-2"
 />
 </div>

 {/* Delivery Option (Physical Goods) */}
 <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
 <input
 type="checkbox"
 id="deliveryToggle"
 checked={allowsDelivery}
 onChange={(e) => setAllowsDelivery(e.target.checked)}
 className="w-4 h-4 text-brand-600 rounded border-slate-300 focus:ring-brand-500 cursor-pointer"
 />
 <label htmlFor="deliveryToggle" className="text-xs font-semibold text-slate-700 cursor-pointer flex items-center gap-1.5">
 <Truck className="w-4 h-4 text-slate-500" />
 <span>I can also offer local hand-delivery within my town</span>
 </label>
 </div>
 </>
 )}
 </div>

 {/* 3.4 Safety & Terms Agreement */}
 <div className="bg-emerald-50/80 border-b sm:border border-emerald-200/80 sm:rounded-2xl px-4 py-4 sm:p-5 space-y-2">
 <div className="flex items-start gap-3">
 <input
 type="checkbox"
 id="terms"
 checked={termsAgreed}
 onChange={(e) => setTermsAgreed(e.target.checked)}
 className="mt-1 h-4 w-4 accent-emerald-600 rounded border-emerald-300 cursor-pointer"
 />
 <label htmlFor="terms" className="text-xs text-emerald-950 leading-relaxed cursor-pointer">
 {mode === 'service' ? (
 <>
 <strong>Direct Safe Service Blueprint:</strong> I agree to confirm scope, pricing, and milestones clearly before work begins and inspect work before final payment. oBuy charges zero commission and assumes no liability for off-platform funds.
 </>
 ) : (
 <>
 <strong>Direct Safe Deal Blueprint:</strong> I agree that all transactions take place in-person with thorough inspection before payment. oBuy charges zero commission and assumes no liability for off-platform funds.
 </>
 )}
 </label>
 </div>
 </div>

 {/* Step 3 Actions */}
 <div className="flex items-center justify-between px-4 py-4 sm:px-0 sm:pt-2 gap-2">
 <button
 type="button"
 onClick={() => setStep(2)}
 className="px-6 py-3 border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold text-xs sm:text-sm rounded-2xl transition inline-flex items-center gap-2 cursor-pointer"
 >
 <ArrowLeft className="w-4 h-4" />
 <span>{mode === 'service' ? 'Back to Details' : 'Back to Specifics'}</span>
 </button>

 <button
 type="submit"
 disabled={submitting}
 className="px-8 py-3.5 bg-gradient-to-r from-brand-600 to-brand-700 hover:from-brand-700 hover:to-brand-800 text-white font-black text-sm rounded-2xl transition inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 active:scale-95"
 >
 {submitting ? (
 <span>{isEditMode ? 'Saving Changes...' : mode === 'service' ? 'Publishing Service...' : 'Publishing Listing...'}</span>
 ) : (
 <>
 <span>
 {isEditMode
 ? 'Save Listing Changes'
 : mode === 'service'
 ? 'Publish Service Now'
 : 'Publish Listing Now'}
 </span>
 <Check className="w-4 h-4 stroke-[3]" />
 </>
 )}
 </button>
 </div>
 </form>
 )}
 </div>

 {/* Right Sticky Column: Live Listing Card Preview (4 Columns) */}
 <div className="hidden lg:block lg:col-span-4 lg:self-stretch">
 <div className="sticky top-24 space-y-4">
 <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 uppercase tracking-wider">
 <Eye className="w-4 h-4 text-brand-600" />
 <span>Live Marketplace Preview</span>
 </div>

 {/* Preview Card */}
 <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-3 select-none">
 <div className="relative aspect-square rounded-xl bg-slate-100 overflow-hidden flex items-center justify-center border border-slate-200/80">
 {images.length > 0 ? (
 <img src={resolveMediaUrl(images[0].url)} alt="" className="w-full h-full object-cover" />
 ) : (
 <div className="flex flex-col items-center justify-center text-slate-400 gap-1.5 p-4 text-center">
 <Camera className="w-8 h-8 stroke-1 text-slate-300" />
 <span className="text-[11px] font-medium text-slate-400">Photos will preview here</span>
 </div>
 )}

 {/* Mode Badge */}
 <div className="absolute top-2 left-2 flex items-center gap-1">
 {mode === 'new' && (
 <span className="bg-emerald-600 text-white text-[9px] font-bold px-1.5 py-0.5 rounded ">
 New
 </span>
 )}
 {mode === 'service' && (
 <span className="bg-sky-600 text-white text-[9px] font-bold px-1.5 py-0.5 rounded ">
 Service
 </span>
 )}
 {mode === 'second-hand' && (
 <span className="bg-brand-500 text-white text-[9px] font-bold px-1.5 py-0.5 rounded ">
 Used
 </span>
 )}
 {mode !== 'service' && !hidesCondition && condition && (
 <span className="bg-slate-900/80 text-white text-[9px] font-semibold px-1.5 py-0.5 rounded">
 {condition === 'brand-new' ? 'Sealed' : condition}
 </span>
 )}
 {mode === 'service' && serviceType && (
 <span className="bg-slate-900/80 text-white text-[9px] font-semibold px-1.5 py-0.5 rounded">
 {serviceType}
 </span>
 )}
 </div>

 {acceptsOffers && (
 <div className="absolute bottom-2 right-2 bg-brand-600 text-white text-[9px] font-bold px-2 py-0.5 rounded-full">
 Accepts Offers
 </div>
 )}
 </div>

 <div className="space-y-1">
 <div className="text-lg font-black text-slate-900">
 {price !== '' && !isNaN(Number(price)) ? formatPrice(Number(price), priceType) : '₦0'}
 <span className="text-[11px] font-normal text-slate-500 ml-1">
 ({priceType === 'fixed' ? 'Fixed' : priceType})
 </span>
 </div>
 <h4 className="text-xs font-bold text-slate-800 line-clamp-2 leading-snug">
 {title || (mode === 'service' ? 'Your service title will preview here...' : 'Your listing title will preview here...')}
 </h4>
 <div className="flex items-center justify-between text-[11px] text-slate-500 pt-2 border-t border-slate-100">
 <span className="flex items-center gap-1 truncate">
 <MapPin className="w-3 h-3 text-slate-400" />
 {city || 'Location'}
 </span>
 <span className="font-semibold text-slate-600 shrink-0">{category}</span>
 </div>
 </div>
 </div>

 {/* Trust Callout */}
 <div className="p-3.5 bg-emerald-50/80 border border-emerald-200/80 rounded-2xl text-[11px] text-emerald-900 space-y-1">
 <p className="font-bold flex items-center gap-1 text-emerald-900">
 <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
 {mode === 'service' ? 'Client Inquiries & Bookings' : 'Buyer Inquiries & Offers'}
 </p>
 <p className="text-emerald-800/90 leading-relaxed">
 {mode === 'service'
 ? 'Interested clients will chat with you directly in-app to discuss scope, schedule, and confirm your rate.'
 : 'Interested buyers will chat with you directly in-app. You can accept or counter offers with one tap.'}
 </p>
 </div>
 </div>
 </div>
 </div>
 </div>
 )}
 {(isEditMode ? postMode === 'bulk' : bulkMounted) && (
 <div className={postMode === 'bulk' ? '' : 'hidden'}>
 <BulkPostPanel
 key={editBatchId || 'new-batch'}
 user={user}
 showToast={showToast}
 navigate={navigate}
 step={bulkStep}
 setStep={setBulkStep}
 maxStep={bulkMaxStep}
 setMaxStep={setBulkMaxStep}
 finished={bulkFinished}
 setFinished={setBulkFinished}
 editBatchId={isEditMode ? editBatchId : null}
 focusId={isEditMode ? editListingId : null}
 />
 </div>
 )}
 </div>

 {/* AI Listing Wizard Co-Pilot Sheet / Modal */}
 <ResponsiveSheet
 open={aiModalOpen}
 onClose={() => setAiModalOpen(false)}
 title="Listing Wizard AI Co-Pilot"
 description={
 mode === 'service'
 ? 'Auto-generate service title, format, description, and suggested Nigerian rate'
 : 'Auto-generate title, specs, description, and Nigerian market price'
 }
 maxWidth="max-w-2xl"
 showDefaultHeader={false}
 headerSlot={
 <div className="flex items-start justify-between gap-3 px-5 py-3.5 sm:px-6 sm:py-5 border-b border-slate-100">
 <div className="flex items-center gap-2.5 min-w-0">
 <div className="w-9 h-9 rounded-xl bg-brand-600 text-white flex items-center justify-center shrink-0">
 <Sparkles className="w-4 h-4 text-amber-300" />
 </div>
 <div className="min-w-0">
 <h3 className="text-sm sm:text-base font-black text-slate-900 leading-tight">
 {mode === 'service' ? 'Service AI Co-Pilot' : 'Listing Wizard AI Co-Pilot'}
 </h3>
 <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 leading-snug">
 {mode === 'service'
 ? 'Auto-generate service title, format, description, and suggested Nigerian rate'
 : 'Auto-generate title, specs, description, and Nigerian market price'}
 </p>
 </div>
 </div>
 <button
 type="button"
 onClick={() => setAiModalOpen(false)}
 className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition cursor-pointer shrink-0"
 >
 <X className="w-5 h-5" />
 </button>
 </div>
 }
 bodyClassName="p-4 sm:p-6 space-y-4"
 >

 {/* Error if any */}
 {aiError && (
 <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs flex items-center gap-2">
 <AlertCircle className="w-4 h-4 shrink-0" />
 <span>{aiError}</span>
 </div>
 )}

 {!aiDraftResult ? (
 <div className="space-y-4">
 <div>
 <label className="block text-xs font-bold text-slate-700 mb-1.5">
 {mode === 'service'
 ? 'What service do you offer? (Enter rough notes or bullet points)'
 : 'What are you selling? (Enter rough notes or bullet points)'}
 </label>
 <textarea
 rows={4}
 value={aiPrompt}
 onChange={(e) => setAiPrompt(e.target.value)}
 placeholder={
 mode === 'service'
 ? 'e.g. Mobile & in-shop barber in Benin City (Ugbowo/GRA). Clean fades, beard grooming, kids cuts. Open Mon-Sat 9am-7pm, starting from 5k.'
 : 'e.g. Clean UK-used HP EliteBook 840 G6 in Uromi. Core i5, 16GB RAM, 512GB SSD, 4 hours battery backup. Minor scratch on bezel, charger included. Looking for 240k.'
 }
 className="w-full text-xs border border-slate-300 rounded-2xl p-3.5 focus:outline-none focus:ring-2 focus:ring-brand-200 text-slate-900 leading-relaxed"
 />
 </div>

 {/* Quick Samples */}
 <div>
 <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
 Or try a sample template:
 </span>
 <div className="flex flex-wrap gap-1.5">
 {(mode === 'service'
 ? [
 'Solar inverter installation & residential conduit wiring in Uromi, home visits Mon-Sat',
 'Professional fade haircuts & beard grooming in Benin City, shop & home service from 5k',
 'Split AC servicing, gas refill & installation across Ikeja and Lekki',
 'WAEC & JAMB Mathematics private home tutor in Abuja Wuse 2, weekday evenings',
 ]
 : [
 'iPhone 12 Pro 128GB Pacific Blue in Uromi, 85% battery, clean condition',
 'Hisense 43-Inch Smart 4K TV with remote, Netflix/YouTube ready, excellent display',
 'Lutian 3.5kVA key-start generator, 100% copper coil, powers freezer and AC',
 'Neat Tokunbo 2012 Toyota Corolla LE in Benin City, cold AC, first body',
 ]
 ).map((sample, sIdx) => (
 <button
 key={sIdx}
 type="button"
 onClick={() => {
 setAiPrompt(sample);
 handleGenerateAiDraft(sample);
 }}
 disabled={aiLoading}
 className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-brand-50 hover:text-brand-700 text-slate-700 text-[11px] font-medium border border-slate-200 transition cursor-pointer text-left"
 >
 {sample.slice(0, 45)}...
 </button>
 ))}
 </div>
 </div>

 <div className="pt-2 flex items-center justify-end gap-2">
 <button
 type="button"
 onClick={() => setAiModalOpen(false)}
 className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-xs font-bold hover:bg-slate-50 transition cursor-pointer"
 >
 Cancel
 </button>
 <button
 type="button"
 onClick={() => handleGenerateAiDraft()}
 disabled={!aiPrompt.trim() || aiLoading}
 className="px-5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2 transition cursor-pointer"
 >
 {aiLoading ? (
 <>
 <Loader2 className="w-4 h-4 animate-spin" />
 <span>Analyzing & Drafting with oBuy AI...</span>
 </>
 ) : (
 <>
 <Sparkles className="w-4 h-4 text-amber-300" />
 <span>{mode === 'service' ? 'Generate Service Draft' : 'Generate Listing Draft'}</span>
 </>
 )}
 </button>
 </div>
 </div>
 ) : (
 /* Draft Result Preview */
 <div className="space-y-4">
 <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-between text-xs text-emerald-800">
 <span className="font-bold flex items-center gap-1.5">
 <CheckCircle2 className="w-4 h-4 text-emerald-600" />
 {mode === 'service' ? 'Service draft ready for review!' : 'Listing draft ready for review!'}
 </span>
 <button
 type="button"
 onClick={() => setAiDraftResult(null)}
 className="text-xs text-brand-700 font-bold hover:underline cursor-pointer"
 >
 Edit Prompt
 </button>
 </div>

 <div className="space-y-3 bg-slate-50 p-4 rounded-2xl border border-slate-200 text-xs">
 <div>
 <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-0.5">
 Generated Title
 </span>
 <p className="font-black text-slate-900 text-sm">{aiDraftResult.title}</p>
 </div>

 <div className="flex flex-wrap gap-2 pt-1">
 <span className="px-2.5 py-1 rounded-full bg-brand-100 text-brand-700 font-bold text-[11px] border border-brand-200">
 Category: {aiDraftResult.category}
 </span>
 {mode === 'service' && aiDraftResult.serviceType && (
 <span className="px-2.5 py-1 rounded-full bg-sky-100 text-sky-800 font-bold text-[11px] border border-sky-200">
 Format: {aiDraftResult.serviceType}
 </span>
 )}
 {mode !== 'service' && aiDraftResult.condition && aiDraftResult.condition !== 'not-applicable' && (
 <span className="px-2.5 py-1 rounded-full bg-slate-200 text-slate-700 font-bold text-[11px]">
 Condition: {aiDraftResult.condition}
 </span>
 )}
 </div>

 {/* Price Valuation Corridor (flat, spacious rows - zero cramped inner cards, handles ₦1,000,000+ cleanly) */}
 {aiDraftResult.priceCorridor && (
 <div className="pt-3 border-t border-slate-200 space-y-2">
 <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
 {mode === 'service' ? 'Suggested Nigerian Rate Range (₦)' : 'Nigerian Market Price Valuation (₦)'}
 </span>
 <div className="divide-y divide-slate-200/80 sm:divide-y-0 sm:grid sm:grid-cols-3 sm:gap-4">
 <div className="flex items-center justify-between sm:flex-col sm:items-start gap-2 py-2 sm:py-1">
 <span className="text-xs text-slate-500 font-medium">{mode === 'service' ? 'Entry Rate' : 'Fast Sale'}</span>
 <span className="text-sm sm:text-base font-bold text-slate-800 tabular-nums whitespace-nowrap">
 {formatPrice(aiDraftResult.priceCorridor.low)}
 </span>
 </div>
 <div className="flex items-center justify-between sm:flex-col sm:items-start gap-2 py-2 sm:py-1 sm:border-l sm:border-slate-200 sm:pl-4">
 <span className="inline-flex items-center gap-1.5 text-xs font-bold text-brand-700">
 <span>Recommended</span>
 </span>
 <span className="text-sm sm:text-base font-black text-brand-900 tabular-nums whitespace-nowrap">
 {formatPrice(aiDraftResult.priceCorridor.recommended)}
 </span>
 </div>
 <div className="flex items-center justify-between sm:flex-col sm:items-start gap-2 py-2 sm:py-1 sm:border-l sm:border-slate-200 sm:pl-4">
 <span className="text-xs text-slate-500 font-medium">{mode === 'service' ? 'Premium Rate' : 'Top Tier'}</span>
 <span className="text-sm sm:text-base font-bold text-slate-800 tabular-nums whitespace-nowrap">
 {formatPrice(aiDraftResult.priceCorridor.high)}
 </span>
 </div>
 </div>
 </div>
 )}

 <div>
 <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-0.5">
 Generated Description
 </span>
 <p className="text-slate-700 whitespace-pre-line leading-relaxed">
 {aiDraftResult.description}
 </p>
 </div>

 {mode === 'service' && aiDraftResult.availabilityNotes && (
 <div className="p-2.5 bg-sky-50 border border-sky-200 rounded-xl text-sky-900">
 <span className="font-bold block text-[11px]">Suggested Availability:</span>
 <span className="text-[11px]">{aiDraftResult.availabilityNotes}</span>
 </div>
 )}

 {mode !== 'service' && aiDraftResult.flawDescription && (
 <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-amber-900">
 <span className="font-bold block text-[11px]">Disclosed Wear / Flaws:</span>
 <span className="text-[11px]">{aiDraftResult.flawDescription}</span>
 </div>
 )}

 {aiDraftResult.preferredMeetupAdvice && (
 <div className="p-2.5 bg-emerald-50 border border-emerald-200/80 rounded-xl text-emerald-900">
 <span className="font-bold block text-[11px]">
 {mode === 'service' ? 'Service Area / Booking Note:' : 'Recommended Safe Meetup:'}
 </span>
 <span className="text-[11px]">{aiDraftResult.preferredMeetupAdvice}</span>
 </div>
 )}
 </div>

 <div className="flex items-center justify-end gap-2 pt-2">
 <button
 type="button"
 onClick={() => setAiDraftResult(null)}
 className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-xs font-bold hover:bg-slate-50 transition cursor-pointer"
 >
 Back to Prompt
 </button>
 <button
 type="button"
 onClick={handleApplyAiDraft}
 className="px-5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold flex items-center gap-2 transition cursor-pointer"
 >
 <Check className="w-4 h-4" />
 <span>Apply to Listing Wizard</span>
 </button>
 </div>
 </div>
 )}
 </ResponsiveSheet>
 </div>
 );
}
