import React, { useState } from 'react';
import API, { resolveMediaUrl } from '../../services/api';
import {
  Phone,
  MapPin,
  Truck,
  ShieldCheck,
  Clock,
  ArrowRight,
  Copy,
  Check,
  MessageCircle,
  Send,
  Globe,
  Building2,
} from 'lucide-react';

const SCOPE_META = {
  local: { label: 'Local Dispatch', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  interstate: { label: 'Inter-State', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  both: { label: 'Local & Inter-State', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
};

const VEHICLE_LABELS = {
  bike: 'Bike',
  car: 'Car',
  van: 'Van',
  'bus-waybill': 'Bus / Waybill',
  truck: 'Truck',
};

const toTelHref = (phone) => {
  const clean = String(phone || '').replace(/[^\d+]/g, '');
  return clean ? `tel:${clean}` : '';
};

const toWhatsAppHref = (raw, itemTitle = '') => {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  const intl = digits.startsWith('0') && digits.length === 11 ? `234${digits.slice(1)}` : digits;
  const text = itemTitle
    ? `Hello, I found your contact on oBuy Trusted Logistics. I need delivery for "${itemTitle}".`
    : 'Hello, I found your contact on oBuy Trusted Logistics and need a delivery.';
  return `https://wa.me/${intl}?text=${encodeURIComponent(text)}`;
};

export default function LogisticsPartnerCard({
  partner,
  compact = false,
  itemTitle = '',
  onShareToChat = null,
  sharing = false,
}) {
  const [copied, setCopied] = useState(false);

  if (!partner) return null;

  const scopeInfo = SCOPE_META[partner.serviceScope] || SCOPE_META.local;
  const phone = partner.contacts?.phone || '';
  const secondaryPhone = partner.contacts?.secondaryPhone || '';
  const whatsapp = partner.contacts?.whatsapp || '';
  const officeAddress = partner.contacts?.officeAddress || '';
  const avatarSrc = partner.avatar ? resolveMediaUrl(partner.avatar) : '';

  const trackClick = () => {
    if (!partner._id) return;
    API.post(`/logistics/${partner._id}/click`).catch(() => {});
  };

  const handleCopyPhone = () => {
    if (!phone || !navigator.clipboard) return;
    navigator.clipboard
      .writeText(phone)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => {});
  };

  const locationSummary = [partner.baseCity, partner.baseLga, partner.baseState]
    .filter((v, idx, arr) => v && arr.findIndex((x) => x?.toLowerCase() === v.toLowerCase()) === idx)
    .join(', ');

  return (
    <div
      className={`bg-white border border-slate-200 rounded-2xl ${
        compact ? 'p-3.5 space-y-2.5' : 'p-4 sm:p-5 space-y-3'
      } transition hover:border-slate-300`}
    >
      {/* Top row: Avatar, Name, Badges */}
      <div className="flex items-start gap-3">
        <div
          className={`${
            compact ? 'w-11 h-11' : 'w-12 h-12'
          } rounded-xl bg-brand-50 border border-brand-200/80 text-brand-600 flex items-center justify-center shrink-0 overflow-hidden`}
        >
          {avatarSrc ? (
            <img
              src={avatarSrc}
              alt={partner.name}
              className="w-full h-full object-cover"
              loading="lazy"
              decoding="async"
            />
          ) : (
            <Truck className={compact ? 'w-5 h-5' : 'w-6 h-6'} />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-sm font-black text-slate-900 truncate">{partner.name}</h3>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold shrink-0">
              <ShieldCheck className="w-3 h-3 text-emerald-600" />
              {partner.badgeLabel || 'oBuy Vetted'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 mt-1">
            <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${scopeInfo.cls}`}>
              {scopeInfo.label}
            </span>
            {partner.nationwide && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold">
                <Globe className="w-2.5 h-2.5" />
                Nationwide
              </span>
            )}
            {partner.matchReason && (
              <span className="text-[10px] font-semibold text-brand-700 bg-brand-50 px-2 py-0.5 rounded-full border border-brand-200/70">
                {partner.matchReason}
              </span>
            )}
          </div>

          {partner.contactPerson && (
            <p className="text-[11px] text-slate-500 mt-1">
              Contact: <span className="font-semibold text-slate-700">{partner.contactPerson}</span>
            </p>
          )}
        </div>
      </div>

      {/* Location & Coverage Details */}
      <div className="space-y-1.5 text-xs text-slate-600">
        {locationSummary && (
          <div className="flex items-start gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
            <span className="font-semibold text-slate-800">{locationSummary}</span>
          </div>
        )}

        {partner.coverageAreas?.length > 0 && (
          <p className="text-[11px] text-slate-600 leading-relaxed">
            <span className="font-semibold text-slate-700">Local areas: </span>
            {partner.coverageAreas.join(', ')}
          </p>
        )}

        {partner.travelStates?.length > 0 && (
          <p className="text-[11px] text-slate-600 leading-relaxed">
            <span className="font-semibold text-slate-700">Travels to: </span>
            {partner.travelStates.join(', ')}
          </p>
        )}

        {partner.routes?.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {partner.routes.slice(0, compact ? 3 : 6).map((rt, idx) => (
              <span
                key={idx}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-50 border border-slate-200 text-[10px] font-semibold text-slate-700"
              >
                <span>{rt.fromCity || rt.fromState}</span>
                <ArrowRight className="w-2.5 h-2.5 text-slate-400" />
                <span>{rt.toCity || rt.toState}</span>
                {rt.eta && <span className="text-slate-400">({rt.eta})</span>}
              </span>
            ))}
          </div>
        )}

        {officeAddress && (
          <div className="flex items-start gap-1.5 text-[11px] text-slate-500">
            <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
            <span>{officeAddress}</span>
          </div>
        )}

        {(partner.workingHours || partner.priceGuide) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 pt-0.5">
            {partner.workingHours && (
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3 h-3 text-slate-400" />
                {partner.workingHours}
              </span>
            )}
            {partner.priceGuide && (
              <span className="font-semibold text-slate-700">{partner.priceGuide}</span>
            )}
          </div>
        )}

        {!compact && partner.bio && (
          <p className="text-[11px] text-slate-600 leading-relaxed pt-0.5">{partner.bio}</p>
        )}

        {partner.vehicleTypes?.length > 0 && (
          <div className="flex flex-wrap gap-1 pt-0.5">
            {partner.vehicleTypes.map((v) => (
              <span
                key={v}
                className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-semibold"
              >
                {VEHICLE_LABELS[v] || v}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Action Bar: Call-first primary CTA + optional secondary/WhatsApp/Copy/Share */}
      <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
        {phone && (
          <a
            href={toTelHref(phone)}
            onClick={trackClick}
            className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition"
          >
            <Phone className="w-3.5 h-3.5 shrink-0" />
            <span>Call {phone}</span>
          </a>
        )}

        {phone && (
          <button
            type="button"
            onClick={handleCopyPhone}
            className="inline-flex items-center justify-center gap-1 px-2.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold border border-slate-200 transition cursor-pointer"
            title="Copy phone number"
            aria-label="Copy phone number"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        )}

        {secondaryPhone && (
          <a
            href={toTelHref(secondaryPhone)}
            onClick={trackClick}
            className="inline-flex items-center justify-center gap-1 px-3 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold border border-slate-200 transition"
            title={`Call alternate number ${secondaryPhone}`}
          >
            <Phone className="w-3.5 h-3.5 text-slate-500" />
            <span>Alt Line</span>
          </a>
        )}

        {whatsapp && (
          <a
            href={toWhatsAppHref(whatsapp, itemTitle)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={trackClick}
            className="inline-flex items-center justify-center gap-1 px-3 py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold border border-emerald-200 transition"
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
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Share in Chat</span>
          </button>
        )}
      </div>
    </div>
  );
}
