import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import API from '../../services/api';
import ResponsiveSheet from '../ResponsiveSheet';
import LogisticsPartnerCard from './LogisticsPartnerCard';
import { NIGERIA_STATES } from '../../shared/nigeria';
import { Truck, ShieldAlert, ArrowRight, Loader2 } from 'lucide-react';

export default function LogisticsMatchSheet({
  open,
  onClose,
  pickupState = '',
  pickupCity = '',
  itemTitle = '',
  onShareToChat = null,
  sharing = false,
}) {
  const [destinationState, setDestinationState] = useState('');
  const [loading, setLoading] = useState(false);
  const [partners, setPartners] = useState([]);
  const [settings, setSettings] = useState(null);
  const [totalGlobal, setTotalGlobal] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);

    API.get('/logistics/match', {
      params: {
        pickupState: pickupState || '',
        pickupCity: pickupCity || '',
        destinationState: destinationState || '',
        limit: 15,
      },
    })
      .then((res) => {
        if (cancelled) return;
        if (res.data?.success) {
          setPartners(res.data.partners || []);
          setSettings(res.data.settings || null);
          setTotalGlobal(res.data.totalActiveGlobal || 0);
        }
      })
      .catch(() => {
        if (!cancelled) setPartners([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, pickupState, pickupCity, destinationState]);

  const pickupLabel = [pickupCity, pickupState].filter(Boolean).join(', ') || 'this listing';

  return (
    <ResponsiveSheet
      open={open}
      onClose={onClose}
      title="Trusted oBuy Logistics"
      description={`Call vetted delivery agents serving ${pickupLabel}`}
      maxWidth="max-w-lg"
      bodyClassName="px-4 sm:px-5 pt-3 pb-6 space-y-3.5"
    >
      {/* Optional Inter-State Destination Selector */}
      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label className="text-[11px] font-bold text-slate-700">
            Need delivery to another state? (Optional)
          </label>
          {destinationState && (
            <button
              type="button"
              onClick={() => setDestinationState('')}
              className="text-[11px] font-bold text-brand-600 hover:underline cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
        <select
          value={destinationState}
          onChange={(e) => setDestinationState(e.target.value)}
          className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:border-brand-500"
        >
          <option value="">Same area / Local dispatch ({pickupState || 'Pickup state'})</option>
          {NIGERIA_STATES.map((st) => (
            <option key={st.name} value={st.name}>
              Deliver to {st.label}
            </option>
          ))}
        </select>
      </div>

      {/* Dynamic Safety Notice */}
      {settings?.safetyNotice && (
        <div className="flex items-start gap-2 p-3 rounded-xl bg-emerald-50/80 border border-emerald-200 text-[11px] text-emerald-900 leading-relaxed">
          <ShieldAlert className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <span>{settings.safetyNotice}</span>
        </div>
      )}

      {/* Matched Agents List */}
      {loading ? (
        <div className="py-10 flex flex-col items-center justify-center gap-2 text-slate-400">
          <Loader2 className="w-6 h-6 text-brand-500 animate-spin" />
          <p className="text-xs font-semibold">Finding trusted agents...</p>
        </div>
      ) : partners.length > 0 ? (
        <div className="space-y-3">
          {partners.map((partner) => (
            <LogisticsPartnerCard
              key={partner._id}
              partner={partner}
              compact
              itemTitle={itemTitle}
              onShareToChat={onShareToChat}
              sharing={sharing}
            />
          ))}
        </div>
      ) : (
        <div className="py-8 px-4 text-center bg-slate-50 border border-slate-200 rounded-2xl space-y-2">
          <div className="w-11 h-11 rounded-2xl bg-white border border-slate-200 text-slate-400 flex items-center justify-center mx-auto">
            <Truck className="w-5 h-5" />
          </div>
          <p className="text-xs font-bold text-slate-800">
            {destinationState
              ? `No direct agent listed for ${pickupState || 'this area'} to ${destinationState} yet`
              : totalGlobal > 0
                ? `No vetted agent listed specifically for ${pickupLabel} yet`
                : 'Trusted logistics agents are being onboarded'}
          </p>
          <p className="text-[11px] text-slate-500">
            {totalGlobal > 0
              ? 'You can browse all active oBuy logistics agents nationwide to find one covering nearby routes.'
              : 'Check back soon or arrange a safe public meetup directly in chat.'}
          </p>
        </div>
      )}

      <div className="pt-1 flex items-center justify-between gap-2">
        <Link
          to={
            pickupState
              ? `/logistics?state=${encodeURIComponent(pickupState)}${
                  destinationState ? `&to=${encodeURIComponent(destinationState)}` : ''
                }`
              : '/logistics'
          }
          onClick={onClose}
          className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold border border-slate-200 transition"
        >
          <span>Browse Full Logistics Directory</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>
    </ResponsiveSheet>
  );
}
