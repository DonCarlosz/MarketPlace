import LogisticsPartner from '../models/LogisticsPartner.js';
import SystemConfig from '../models/SystemConfig.js';
import { normalizeStateName, normalizeLgaName, inferStateLga } from '../shared/nigeria.js';
import { isSafeImageUrl } from '../utils/sanitize.js';

export const LOGISTICS_CONFIG_KEY = 'logistics_settings';

export const VALID_SCOPES = new Set(['local', 'interstate', 'both']);
export const VALID_VEHICLES = new Set(['bike', 'car', 'van', 'bus-waybill', 'truck']);

export const DEFAULT_LOGISTICS_SETTINGS = Object.freeze({
  enabled: true,
  headline: 'Trusted oBuy Logistics',
  subheadline: 'Call vetted local dispatch riders and inter-state delivery agents directly.',
  safetyNotice:
    'oBuy vets partner contacts, while pickup, handling, and delivery fees are agreed directly with the agent. Always verify the item and confirm terms before paying.',
  onboardingContact: '',
});

const CACHE_TTL_MS = 30 * 1000;
let settingsCache = { data: null, expiresAt: 0 };
let aiSummaryCache = { data: null, expiresAt: 0 };

export const invalidateLogisticsCache = () => {
  settingsCache = { data: null, expiresAt: 0 };
  aiSummaryCache = { data: null, expiresAt: 0 };
};

export const sanitizePhone = (raw) => {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[^\d+\s()-]/g, '').trim().slice(0, 30);
};

export const formatWhatsAppDigits = (raw) => {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0') && digits.length === 11) {
    return `234${digits.slice(1)}`;
  }
  if (digits.length >= 10 && digits.length <= 15) {
    return digits;
  }
  return '';
};

const cleanStringList = (input, maxItems = 25, maxLen = 60) => {
  const rawList = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(',')
      : [];
  const seen = new Set();
  const out = [];
  for (const entry of rawList) {
    const val = String(entry || '').trim().slice(0, maxLen);
    const key = val.toLowerCase();
    if (val && !seen.has(key)) {
      seen.add(key);
      out.push(val);
      if (out.length >= maxItems) break;
    }
  }
  return out;
};

const cleanSafeUrl = (raw) => {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 200);
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(trimmed)) return `https://${trimmed}`;
  return '';
};

export const sanitizePartnerPayload = (body = {}) => {
  const errors = [];
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
  if (!name) errors.push('Partner or company name is required.');

  const rawContacts = body.contacts && typeof body.contacts === 'object' ? body.contacts : {};
  const phone = sanitizePhone(rawContacts.phone ?? body.phone ?? '');
  if (!phone || phone.replace(/\D/g, '').length < 7) {
    errors.push('A valid primary phone number is required.');
  }

  const rawBaseState = typeof body.baseState === 'string' ? body.baseState.trim() : '';
  const normalizedBaseState = normalizeStateName(rawBaseState);
  if (!normalizedBaseState) {
    errors.push('Please select a valid Nigerian base state.');
  }

  const baseLga =
    normalizedBaseState && typeof body.baseLga === 'string'
      ? normalizeLgaName(normalizedBaseState, body.baseLga.trim()) || body.baseLga.trim().slice(0, 80)
      : '';

  const baseCity = typeof body.baseCity === 'string' ? body.baseCity.trim().slice(0, 80) : '';

  const serviceScope = VALID_SCOPES.has(body.serviceScope) ? body.serviceScope : 'local';

  const rawTravelStates = Array.isArray(body.travelStates)
    ? body.travelStates
    : typeof body.travelStates === 'string'
      ? body.travelStates.split(',')
      : [];
  const travelStates = [];
  for (const s of rawTravelStates) {
    const norm = normalizeStateName(String(s || '').trim());
    if (norm && !travelStates.includes(norm)) travelStates.push(norm);
  }

  const nationwide = Boolean(body.nationwide);

  const rawVehicles = Array.isArray(body.vehicleTypes) ? body.vehicleTypes : [];
  const vehicleTypes = rawVehicles.filter((v) => VALID_VEHICLES.has(v));
  if (vehicleTypes.length === 0) vehicleTypes.push('bike');

  const rawRoutes = Array.isArray(body.routes) ? body.routes.slice(0, 20) : [];
  const routes = rawRoutes
    .map((r) => {
      if (!r || typeof r !== 'object') return null;
      const fromState = normalizeStateName(String(r.fromState || '').trim()) || normalizedBaseState || '';
      const toState = normalizeStateName(String(r.toState || '').trim()) || '';
      const fromCity = String(r.fromCity || '').trim().slice(0, 80);
      const toCity = String(r.toCity || '').trim().slice(0, 80);
      const eta = String(r.eta || '').trim().slice(0, 60);
      const priceHint = String(r.priceHint || '').trim().slice(0, 80);
      if (!toState && !toCity) return null;
      return { fromState, fromCity, toState, toCity, eta, priceHint };
    })
    .filter(Boolean);

  // Ensure route destination states are also reflected in travelStates when interstate/both
  if (serviceScope !== 'local') {
    for (const rt of routes) {
      if (rt.toState && !travelStates.includes(rt.toState)) {
        travelStates.push(rt.toState);
      }
    }
  }

  const avatar = typeof body.avatar === 'string' ? body.avatar.trim() : '';
  if (avatar && !isSafeImageUrl(avatar)) {
    errors.push('Invalid partner logo/photo URL.');
  }

  const priorityNum = Number(body.priority);
  const priority = Number.isFinite(priorityNum) ? Math.max(-100, Math.min(1000, Math.round(priorityNum))) : 0;

  if (errors.length > 0) {
    return { errors, data: null };
  }

  return {
    errors: [],
    data: {
      name,
      contactPerson: typeof body.contactPerson === 'string' ? body.contactPerson.trim().slice(0, 80) : '',
      avatar,
      bio: typeof body.bio === 'string' ? body.bio.trim().slice(0, 500) : '',
      badgeLabel:
        typeof body.badgeLabel === 'string' && body.badgeLabel.trim()
          ? body.badgeLabel.trim().slice(0, 40)
          : 'oBuy Vetted',
      contacts: {
        phone,
        secondaryPhone: sanitizePhone(rawContacts.secondaryPhone ?? body.secondaryPhone ?? ''),
        whatsapp: sanitizePhone(rawContacts.whatsapp ?? body.whatsapp ?? ''),
        email:
          typeof (rawContacts.email ?? body.email) === 'string'
            ? String(rawContacts.email ?? body.email).trim().toLowerCase().slice(0, 120)
            : '',
        website: cleanSafeUrl(rawContacts.website ?? body.website ?? ''),
        instagram:
          typeof (rawContacts.instagram ?? body.instagram) === 'string'
            ? String(rawContacts.instagram ?? body.instagram).trim().replace(/^@+/, '').slice(0, 80)
            : '',
        officeAddress:
          typeof (rawContacts.officeAddress ?? body.officeAddress) === 'string'
            ? String(rawContacts.officeAddress ?? body.officeAddress).trim().slice(0, 200)
            : '',
      },
      serviceScope,
      baseState: normalizedBaseState,
      baseLga,
      baseCity,
      coverageAreas: cleanStringList(body.coverageAreas, 30, 60),
      travelStates,
      nationwide,
      routes,
      vehicleTypes,
      cargoTags: cleanStringList(body.cargoTags, 20, 40),
      priceGuide: typeof body.priceGuide === 'string' ? body.priceGuide.trim().slice(0, 160) : '',
      workingHours: typeof body.workingHours === 'string' ? body.workingHours.trim().slice(0, 120) : '',
      paymentMethods: cleanStringList(body.paymentMethods, 10, 40),
      notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '',
      isActive: body.isActive === undefined ? true : Boolean(body.isActive),
      isFeatured: Boolean(body.isFeatured),
      priority,
      internalNotes: typeof body.internalNotes === 'string' ? body.internalNotes.trim().slice(0, 1000) : '',
    },
  };
};

export const serializePublicPartner = (doc) => {
  if (!doc) return null;
  const p = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    _id: String(p._id),
    name: p.name || '',
    contactPerson: p.contactPerson || '',
    avatar: p.avatar || '',
    bio: p.bio || '',
    badgeLabel: p.badgeLabel || 'oBuy Vetted',
    contacts: {
      phone: p.contacts?.phone || '',
      secondaryPhone: p.contacts?.secondaryPhone || '',
      whatsapp: p.contacts?.whatsapp || '',
      email: p.contacts?.email || '',
      website: p.contacts?.website || '',
      instagram: p.contacts?.instagram || '',
      officeAddress: p.contacts?.officeAddress || '',
    },
    serviceScope: p.serviceScope || 'local',
    baseState: p.baseState || '',
    baseLga: p.baseLga || '',
    baseCity: p.baseCity || '',
    coverageAreas: Array.isArray(p.coverageAreas) ? p.coverageAreas : [],
    travelStates: Array.isArray(p.travelStates) ? p.travelStates : [],
    nationwide: Boolean(p.nationwide),
    routes: Array.isArray(p.routes) ? p.routes : [],
    vehicleTypes: Array.isArray(p.vehicleTypes) ? p.vehicleTypes : ['bike'],
    cargoTags: Array.isArray(p.cargoTags) ? p.cargoTags : [],
    priceGuide: p.priceGuide || '',
    workingHours: p.workingHours || '',
    paymentMethods: Array.isArray(p.paymentMethods) ? p.paymentMethods : [],
    notes: p.notes || '',
    isFeatured: Boolean(p.isFeatured),
    priority: Number(p.priority) || 0,
    contactClicks: Number(p.contactClicks) || 0,
    verifiedAt: p.verifiedAt || p.createdAt || null,
  };
};

export const buildLogisticsCardSnapshot = (partner) => {
  const pub = serializePublicPartner(partner);
  if (!pub) return null;
  return {
    partnerId: pub._id,
    name: pub.name,
    contactPerson: pub.contactPerson,
    badgeLabel: pub.badgeLabel,
    serviceScope: pub.serviceScope,
    baseState: pub.baseState,
    baseCity: pub.baseCity,
    phone: pub.contacts.phone,
    secondaryPhone: pub.contacts.secondaryPhone,
    whatsapp: pub.contacts.whatsapp,
    officeAddress: pub.contacts.officeAddress,
    priceGuide: pub.priceGuide,
    vehicleTypes: pub.vehicleTypes,
  };
};

const lower = (s) => String(s || '').trim().toLowerCase();

const servesState = (partner, stateName) => {
  if (!stateName) return false;
  if (partner.baseState === stateName) return true;
  if (partner.nationwide && partner.serviceScope !== 'local') return true;
  if (Array.isArray(partner.travelStates) && partner.travelStates.includes(stateName)) return true;
  if (
    Array.isArray(partner.routes) &&
    partner.routes.some((r) => r.fromState === stateName || r.toState === stateName)
  ) {
    return true;
  }
  return false;
};

const matchesAreaTerm = (partner, rawTerm, stateHint = '') => {
  const q = lower(rawTerm);
  if (!q) return false;
  if (lower(partner.baseCity).includes(q) || lower(partner.baseLga).includes(q)) return true;
  if (lower(partner.contacts?.officeAddress).includes(q)) return true;
  if (Array.isArray(partner.coverageAreas) && partner.coverageAreas.some((a) => lower(a).includes(q))) {
    return true;
  }
  if (
    Array.isArray(partner.routes) &&
    partner.routes.some((r) => lower(r.fromCity).includes(q) || lower(r.toCity).includes(q))
  ) {
    return true;
  }
  // Cross-match town <-> LGA using shared Nigerian dataset (e.g. searching "Abraka" matches "Ethiope East" and vice versa)
  if (stateHint) {
    const inferredQueryLga = inferStateLga({ state: stateHint, city: rawTerm })?.lga;
    if (inferredQueryLga && lower(partner.baseLga) === lower(inferredQueryLga)) return true;
    const normalizedQueryLga = normalizeLgaName(stateHint, rawTerm);
    if (normalizedQueryLga) {
      const targetLgaLower = lower(normalizedQueryLga);
      if (lower(partner.baseLga) === targetLgaLower) return true;
      if (partner.baseCity && lower(inferStateLga({ state: stateHint, city: partner.baseCity })?.lga) === targetLgaLower) {
        return true;
      }
      if (
        Array.isArray(partner.coverageAreas) &&
        partner.coverageAreas.some(
          (area) => lower(inferStateLga({ state: stateHint, city: area })?.lga) === targetLgaLower
        )
      ) {
        return true;
      }
    }
  }
  return false;
};

/**
 * Pure ranking & filtering engine for both `/api/logistics` and `/api/logistics/match`.
 * Returns `{ matched: boolean, score: number, matchReason: string }`.
 */
export const evaluatePartnerMatch = (
  partner,
  {
    pickupState = '',
    pickupLga = '',
    pickupCity = '',
    destinationState = '',
    scope = '',
    vehicle = '',
    search = '',
    strictArea = false,
  } = {}
) => {
  const resolvedPickup =
    normalizeStateName(pickupState) ||
    (pickupCity ? inferStateLga({ city: pickupCity }).state : null) ||
    (pickupLga ? inferStateLga({ lga: pickupLga }).state : null) ||
    '';
  const resolvedDest = normalizeStateName(destinationState) || '';
  const areaInputs = [pickupCity, pickupLga]
    .map((v) => String(v || '').trim())
    .filter((v, idx, arr) => v && arr.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === idx);
  const primaryAreaLabel = areaInputs[0] || '';
  const hasAreaQuery = areaInputs.length > 0;
  const areaHit =
    hasAreaQuery && areaInputs.some((term) => matchesAreaTerm(partner, term, resolvedPickup));
  const cleanSearch = lower(search);

  // Scope filter
  if (scope && scope !== 'all') {
    if (scope === 'local' && partner.serviceScope === 'interstate') return { matched: false, score: 0, matchReason: '' };
    if (scope === 'interstate' && partner.serviceScope === 'local') return { matched: false, score: 0, matchReason: '' };
    if (scope === 'both' && partner.serviceScope !== 'both') return { matched: false, score: 0, matchReason: '' };
  }

  // Vehicle filter
  if (vehicle && vehicle !== 'all') {
    if (!Array.isArray(partner.vehicleTypes) || !partner.vehicleTypes.includes(vehicle)) {
      return { matched: false, score: 0, matchReason: '' };
    }
  }

  // Free-text search filter
  if (cleanSearch) {
    const haystack = [
      partner.name,
      partner.contactPerson,
      partner.bio,
      partner.baseState,
      partner.baseLga,
      partner.baseCity,
      partner.priceGuide,
      partner.notes,
      partner.contacts?.phone,
      partner.contacts?.officeAddress,
      ...(partner.coverageAreas || []),
      ...(partner.travelStates || []),
      ...(partner.cargoTags || []),
      ...(partner.routes || []).flatMap((r) => [r.fromState, r.fromCity, r.toState, r.toCity]),
    ]
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(cleanSearch)) {
      return { matched: false, score: 0, matchReason: '' };
    }
  }

  let score = (partner.isFeatured ? 25 : 0) + (Number(partner.priority) || 0);
  let matchReason = '';

  const isInterstateQuery = Boolean(resolvedPickup && resolvedDest && resolvedPickup !== resolvedDest);

  if (isInterstateQuery) {
    if (partner.serviceScope === 'local') {
      return { matched: false, score: 0, matchReason: '' };
    }
    const exactRoute = (partner.routes || []).find(
      (r) =>
        (r.fromState === resolvedPickup && r.toState === resolvedDest) ||
        (r.fromState === resolvedDest && r.toState === resolvedPickup)
    );
    const servesPickup = servesState(partner, resolvedPickup);
    const servesDest = servesState(partner, resolvedDest);

    if (exactRoute) {
      score += 200;
      matchReason = `Direct ${resolvedPickup} <-> ${resolvedDest} route`;
    } else if (servesPickup && servesDest) {
      score += 140;
      matchReason = `Covers ${resolvedPickup} & ${resolvedDest}`;
    } else if (partner.nationwide && (servesPickup || partner.baseState === resolvedPickup)) {
      score += 100;
      matchReason = `Nationwide travel from ${partner.baseState}`;
    } else if (partner.nationwide) {
      score += 70;
      matchReason = 'Nationwide inter-state logistics';
    } else {
      return { matched: false, score: 0, matchReason: '' };
    }

    if (areaHit) {
      score += 45;
      matchReason = `${matchReason} · Covers ${primaryAreaLabel}`;
    }
  } else if (resolvedPickup) {
    const isBaseState = partner.baseState === resolvedPickup;
    const inTravelStates = Array.isArray(partner.travelStates) && partner.travelStates.includes(resolvedPickup);
    const inRoutes =
      Array.isArray(partner.routes) &&
      partner.routes.some((r) => r.fromState === resolvedPickup || r.toState === resolvedPickup);

    // When a user explicitly narrows to a town/LGA in the directory (e.g. Delta -> Abraka),
    // filter out unrelated towns in that state instead of mixing distant cities together.
    if (strictArea && hasAreaQuery && !areaHit) {
      return { matched: false, score: 0, matchReason: '' };
    }

    if (isBaseState && areaHit) {
      score += 195;
      matchReason = `Covers ${primaryAreaLabel || partner.baseCity || resolvedPickup}`;
    } else if (areaHit) {
      score += 165;
      matchReason = `Covers ${primaryAreaLabel}`;
    } else if (isBaseState) {
      score += 140;
      matchReason = `Based in ${partner.baseCity || resolvedPickup}`;
    } else if (inRoutes || inTravelStates) {
      score += 105;
      matchReason = `Travels to ${resolvedPickup}`;
    } else if (partner.nationwide && partner.serviceScope !== 'local') {
      score += 65;
      matchReason = 'Nationwide coverage';
    } else {
      return { matched: false, score: 0, matchReason: '' };
    }
  } else if (resolvedDest) {
    if (servesState(partner, resolvedDest)) {
      score += partner.baseState === resolvedDest ? 130 : 95;
      matchReason =
        partner.baseState === resolvedDest ? `Based in ${resolvedDest}` : `Travels to ${resolvedDest}`;
    } else {
      return { matched: false, score: 0, matchReason: '' };
    }
  } else if (hasAreaQuery) {
    if (areaHit) {
      score += 120;
      matchReason = `Covers ${primaryAreaLabel}`;
    } else if (!strictArea && partner.nationwide) {
      score += 50;
      matchReason = 'Nationwide coverage';
    } else {
      return { matched: false, score: 0, matchReason: '' };
    }
  }

  return { matched: true, score, matchReason };
};

export const getLogisticsSettings = async () => {
  const now = Date.now();
  if (settingsCache.data && now < settingsCache.expiresAt) {
    return settingsCache.data;
  }
  const doc = await SystemConfig.findOne({ key: LOGISTICS_CONFIG_KEY }).lean();
  const merged = {
    ...DEFAULT_LOGISTICS_SETTINGS,
    ...(doc?.value && typeof doc.value === 'object' ? doc.value : {}),
  };
  merged.enabled = merged.enabled !== false;
  settingsCache = { data: merged, expiresAt: now + CACHE_TTL_MS };
  return merged;
};

export const saveLogisticsSettings = async (updates = {}) => {
  const current = await getLogisticsSettings();
  const next = {
    enabled: updates.enabled === undefined ? current.enabled : Boolean(updates.enabled),
    headline:
      typeof updates.headline === 'string' && updates.headline.trim()
        ? updates.headline.trim().slice(0, 100)
        : current.headline,
    subheadline:
      typeof updates.subheadline === 'string'
        ? updates.subheadline.trim().slice(0, 220)
        : current.subheadline,
    safetyNotice:
      typeof updates.safetyNotice === 'string' && updates.safetyNotice.trim()
        ? updates.safetyNotice.trim().slice(0, 500)
        : current.safetyNotice,
    onboardingContact:
      typeof updates.onboardingContact === 'string'
        ? updates.onboardingContact.trim().slice(0, 120)
        : current.onboardingContact,
  };

  await SystemConfig.findOneAndUpdate(
    { key: LOGISTICS_CONFIG_KEY },
    { $set: { value: next } },
    { upsert: true, new: true }
  );
  invalidateLogisticsCache();
  return next;
};

export const getAiLogisticsSummary = async () => {
  const now = Date.now();
  if (aiSummaryCache.data && now < aiSummaryCache.expiresAt) {
    return aiSummaryCache.data;
  }
  try {
    const [settings, partners] = await Promise.all([
      getLogisticsSettings(),
      LogisticsPartner.find({ isActive: true })
        .sort({ isFeatured: -1, priority: -1, createdAt: -1 })
        .limit(30)
        .lean(),
    ]);

    if (!settings.enabled || partners.length === 0) {
      const empty = { enabled: settings.enabled, totalPartners: 0, partners: [] };
      aiSummaryCache = { data: empty, expiresAt: now + CACHE_TTL_MS };
      return empty;
    }

    const summary = {
      enabled: true,
      totalPartners: partners.length,
      safetyNotice: settings.safetyNotice,
      partners: partners.map((p) => ({
        name: p.name,
        scope: p.serviceScope,
        baseState: p.baseState,
        baseCity: p.baseCity || p.baseLga || '',
        coverageAreas: (p.coverageAreas || []).slice(0, 6),
        travelStates: (p.travelStates || []).slice(0, 10),
        nationwide: Boolean(p.nationwide),
        phone: p.contacts?.phone || '',
        vehicles: p.vehicleTypes || [],
        priceGuide: p.priceGuide || '',
      })),
    };
    aiSummaryCache = { data: summary, expiresAt: now + CACHE_TTL_MS };
    return summary;
  } catch {
    return { enabled: false, totalPartners: 0, partners: [] };
  }
};
