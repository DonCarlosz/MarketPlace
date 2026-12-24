import API, { resolveMediaUrl } from '../../services/api';
import {
  Phone,
  MapPin,
  Truck,
  Clock,
  ArrowRight,
  MessageCircle,
  Send,
  Building2,
} from 'lucide-react';

const SCOPE_LABELS = {
  local: 'Local dispatch',
  interstate: 'Inter-state travel',
  both: 'Local & inter-state',
};

const VEHICLE_LABELS = {
  bike: 'Bike',
  car: 'Car',
  van: 'Van',
  'bus-waybill': 'Bus / Waybill',
  truck: 'Truck',
};

const nairaFormat = new Intl.NumberFormat('en-NG', { maximumFractionDigits: 2 });
const formatNaira = (n) => '₦' + nairaFormat.format(n);

// priceGuide is free text set by admins (e.g. "1500" or "From ₦1,500 within town").
// Bare amounts get the naira sign and thousands separators; text that already has a
// currency sign is kept as written, and other text only has its 4+ digit amounts formatted.
const formatPriceGuide = (value) => {
  if (value === null || value === undefined) return '';
  const raw = String(value).trim();
  if (!raw) return '';
  const bare = raw.replace(/^(?:₦|NGN|N)\s*/i, '').replace(/\s*(?:naira|NGN)$/i, '').trim();
  if (/^\d[\d,]*(?:\.\d+)?$/.test(bare)) {
    const n = Number(bare.replace(/,/g, ''));
    if (Number.isFinite(n)) return formatNaira(n);
  }
  if (/₦|\bNGN\b|naira/i.test(raw)) return raw;
  return raw.replace(/\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b|\b\d{4,}(?:\.\d+)?\b/g, (m) => {
    const digits = m.replace(/,/g, '');
    // Skip phone-like numbers (leading 0, or 10+ digits).
    if (digits.startsWith('0') || digits.replace(/\..*$/, '').length >= 10) return m;
    const n = Number(digits);
    return Number.isFinite(n) ? formatNaira(n) : m;
  });
};

// Display-only tidy of working hours (e.g. "Mon-Sat,8am to 10pm" -> "Mon-Sat, 8am to 10pm").
// Stored data is not changed.
const formatWorkingHours = (value) =>
  String(value || '')
    .replace(/\s+/g, ' ')
    .replace(/\s*,\s*/g, ', ')
    .trim();

const normalizeText = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');

const toTelHref = (phone) => {
  const clean = String(phone || '').replace(/[^\d+]/g, '');
  return clean ? `tel:${clean}` : '';
};

const toWhatsAppHref = (raw, itemTitle = '') => {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  const intl = digits.startsWith('0') && digits.length === 11 ? `234${digits.slice(1)}` : digits;
  const text = itemTitle
    ? `Hello, I found your contact on oBuy Logistics. I need delivery for "${itemTitle}".`
    : 'Hello, I found your contact on oBuy Logistics and need a delivery.';
  return `https://wa.me/${intl}?text=${encodeURIComponent(text)}`;
};

export default function LogisticsPartnerCard({
  partner,
  compact = false,
  flat = false,
  itemTitle = '',
  onShareToChat = null,
  sharing = false,
}) {
  if (!partner) return null;

  const scopeLabel = SCOPE_LABELS[partner.serviceScope] || SCOPE_LABELS.local;
  const phone = partner.contacts?.phone || '';
  const secondaryPhone = partner.contacts?.secondaryPhone || '';
  const whatsapp = partner.contacts?.whatsapp || '';
  const officeAddress = partner.contacts?.officeAddress || '';
  const avatarSrc = partner.avatar ? resolveMediaUrl(partner.avatar) : '';

  const trackClick = () => {
    if (!partner._id) return;
    API.post(`/logistics/${partner._id}/click`).catch(() => {});
  };

  const locationSummary = [partner.baseCity, partner.baseLga, partner.baseState]
    .filter((v, idx, arr) => v && arr.findIndex((x) => x?.toLowerCase() === v.toLowerCase()) === idx)
    .join(', ');

  const vehiclesText = (partner.vehicleTypes || [])
    .map((v) => VEHICLE_LABELS[v] || v)
    .join(' · ');

  const priceText = formatPriceGuide(partner.priceGuide);
  const vehiclesAndPrice = [vehiclesText, priceText].filter(Boolean).join(' · ');

  // Hide the office address when it only repeats the location line or the town/LGA/state.
  const officeNorm = normalizeText(officeAddress);
  const locationParts = [partner.baseCity, partner.baseLga, partner.baseState].map(normalizeText).filter(Boolean);
  const showOfficeAddress =
    Boolean(officeNorm) &&
    !normalizeText(locationSummary).includes(officeNorm) &&
    !locationParts.includes(officeNorm);

  const containerClasses = flat
    ? `${compact ? 'py-3.5' : 'py-5'} space-y-2.5`
    : `bg-white border border-slate-200 rounded-2xl ${
        compact ? 'p-4' : 'p-4 sm:p-5'
      } flex flex-col justify-between gap-3.5`;

  return (
    <article className={containerClasses}>
      <div className="space-y-3">
        {/* Top row: Avatar + Name + Clean Inline Meta */}
        <div className="flex items-start gap-3">
          <div
            className={`${
              compact ? 'w-10 h-10' : 'w-11 h-11'
            } rounded-xl bg-white border border-brand-100 text-brand-600 flex items-center justify-center shrink-0 overflow-hidden`}
          >
            {avatarSrc ? (
              <img
                src={avatarSrc}
                alt={partner.name}
                className="w-full h-full object-contain p-1 bg-white"
                loading="lazy"
                decoding="async"
              />
            ) : (
              <Truck className="w-5 h-5 text-brand-600" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-bold text-slate-900 break-words">{partner.name}</h3>
            <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
              {scopeLabel}
              {partner.nationwide ? ' · Nationwide' : ''}
            </p>

            {locationSummary && (
              <p className="text-xs text-slate-600 mt-0.5 flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">{locationSummary}</span>
              </p>
            )}

            {(partner.contactPerson || partner.matchReason) && (
              <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                {partner.contactPerson ? `Contact: ${partner.contactPerson}` : ''}
                {partner.contactPerson && partner.matchReason ? ' · ' : ''}
                {partner.matchReason ? (
                  <span className="font-semibold text-brand-700">{partner.matchReason}</span>
                ) : null}
              </p>
            )}
          </div>
        </div>

        {/* Coverage, Routes, Vehicles & Rates (clean flat text, no pill clutter) */}
        <div className="space-y-1.5 text-xs text-slate-600">
          {partner.coverageAreas?.length > 0 && (
            <p className="text-[11px] text-slate-600 leading-relaxed">
              <span className="font-semibold text-slate-800">Areas: </span>
              {partner.coverageAreas.join(', ')}
            </p>
          )}

          {partner.travelStates?.length > 0 && (
            <p className="text-[11px] text-slate-600 leading-relaxed">
              <span className="font-semibold text-slate-800">Travels to: </span>
              {partner.travelStates.join(', ')}
            </p>
          )}

          {partner.routes?.length > 0 && (
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-700 pt-0.5">
              {partner.routes.slice(0, compact ? 3 : 6).map((rt, idx) => (
                <span key={idx} className="inline-flex items-center gap-1 font-medium">
                  <span>{rt.fromCity || rt.fromState}</span>
                  <ArrowRight className="w-3 h-3 text-slate-400" />
                  <span>{rt.toCity || rt.toState}</span>
                  {rt.eta && <span className="text-slate-400">({rt.eta})</span>}
                </span>
              ))}
            </div>
          )}

          {showOfficeAddress && (
            <p className="text-[11px] text-slate-500 flex items-start gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
              <span>{officeAddress}</span>
            </p>
          )}

          {(vehiclesAndPrice || formatWorkingHours(partner.workingHours)) && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 pt-0.5">
              {vehiclesAndPrice && (
                <span className="font-medium text-slate-700">
                  {vehiclesText}
                  {vehiclesText && priceText ? ' · ' : ''}
                  {priceText && <span className="font-semibold text-slate-800">{priceText}</span>}
                </span>
              )}
              {formatWorkingHours(partner.workingHours) && (
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3 text-slate-400" />
                  {formatWorkingHours(partner.workingHours)}
                </span>
              )}
            </div>
          )}

          {!compact && partner.bio && (
            <p className="text-[11px] text-slate-500 leading-relaxed pt-0.5">{partner.bio}</p>
          )}
        </div>
      </div>

      {/* Action Row: Clean primary Call CTA + quiet secondary utilities */}
      <div className={`${flat ? 'pt-1' : 'pt-3 border-t border-slate-100'} flex flex-wrap items-center gap-2`}>
        {phone && (
          <a
            href={toTelHref(phone)}
            onClick={trackClick}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition"
          >
            <Phone className="w-3.5 h-3.5 shrink-0" />
            <span>Call {phone}</span>
          </a>
        )}

        {secondaryPhone && (
          <a
            href={toTelHref(secondaryPhone)}
            onClick={trackClick}
            className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl text-slate-700 hover:bg-slate-50 border border-slate-200 text-xs font-semibold transition"
            title={`Call alternate number ${secondaryPhone}`}
          >
            <Phone className="w-3.5 h-3.5 text-slate-400" />
            <span>Alt</span>
          </a>
        )}

        {whatsapp && (
          <a
            href={toWhatsAppHref(whatsapp, itemTitle)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={trackClick}
            className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl text-slate-700 hover:bg-slate-50 border border-slate-200 text-xs font-semibold transition"
          >
            <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
            <span>WhatsApp</span>
          </a>
        )}

        {onShareToChat && (
          <button
            type="button"
            disabled={sharing}
            onClick={() => onShareToChat(partner)}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Share in Chat</span>
          </button>
        )}
      </div>
    </article>
  );
}
