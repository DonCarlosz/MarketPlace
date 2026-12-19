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
  pickupLga = '',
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
        pickupLga: pickupLga || '',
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
  }, [open, pickupState, pickupLga, pickupCity, destinationState]);

  const pickupLabel =
    [pickupCity, pickupLga, pickupState]
      .filter((v, idx, arr) => v && arr.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === idx)
      .join(', ') || 'this listing';

  return (
    <ResponsiveSheet
      open={open}
      onClose={onClose}
      title="Delivery Agents"
      description={`Call delivery agents serving ${pickupLabel}`}
      maxWidth="max-w-lg"
      bodyClassName="px-4 sm:px-5 pt-2 pb-6 space-y-3"
    >
      {/* Optional Inter-State Destination Selector (flat row, no nested card) */}
      <div className="pb-3 border-b border-slate-100 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label className="text-[11px] font-bold text-slate-600">
            Delivering to another state? (Optional)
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
          className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:border-brand-500"
        >
          <option value="">Same area / Local dispatch ({pickupState || 'Pickup state'})</option>
          {NIGERIA_STATES.map((st) => (
            <option key={st.name} value={st.name}>
              Deliver to {st.label}
            </option>
          ))}
        </select>
      </div>

      {/* Subtle inline safety guidance */}
      {settings?.safetyNotice && (
        <p className="flex items-start gap-2 text-[11px] text-slate-500 leading-relaxed pb-2 border-b border-slate-100">
          <ShieldAlert className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
          <span>{settings.safetyNotice}</span>
        </p>
      )}

      {/* Matched Agents List (flat divide-y list) */}
      {loading ? (
        <div className="py-10 flex flex-col items-center justify-center gap-2 text-slate-400">
          <Loader2 className="w-5 h-5 text-brand-600 animate-spin" />
          <p className="text-xs font-semibold">Finding delivery agents...</p>
        </div>
      ) : partners.length > 0 ? (
        <div className="divide-y divide-slate-200/80">
          {partners.map((partner) => (
            <LogisticsPartnerCard
              key={partner._id}
              partner={partner}
              compact
              flat
              itemTitle={itemTitle}
              onShareToChat={onShareToChat}
              sharing={sharing}
            />
          ))}
        </div>
      ) : (
        <div className="py-8 text-center space-y-1.5">
          <Truck className="w-6 h-6 text-slate-400 mx-auto" />
          <p className="text-xs font-bold text-slate-800">
            {destinationState
              ? `No direct agent listed for ${pickupState || 'this area'} to ${destinationState} yet`
              : totalGlobal > 0
                ? `No agent listed specifically for ${pickupLabel} yet`
                : 'Delivery agents are being added'}
          </p>
          <p className="text-[11px] text-slate-500">
            {totalGlobal > 0
              ? 'Open the full delivery directory to check agents covering nearby routes.'
              : 'Check back soon or arrange a safe public meetup directly in chat.'}
          </p>
        </div>
      )}

      <div className="pt-2 border-t border-slate-100">
        <Link
          to={
            pickupState
              ? `/logistics?state=${encodeURIComponent(pickupState)}${
                  destinationState ? `&to=${encodeURIComponent(destinationState)}` : ''
                }`
              : '/logistics'
          }
          onClick={onClose}
          className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition"
        >
          <span>Browse All Delivery Agents</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>
    </ResponsiveSheet>
  );
}
