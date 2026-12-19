import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import API from '../services/api';
import { NIGERIA_STATES } from '../shared/nigeria';
import LogisticsPartnerCard from '../components/logistics/LogisticsPartnerCard';
import {
  Truck,
  Search,
  ShieldCheck,
  ShieldAlert,
  Phone,
  RotateCcw,
  ArrowLeft,
} from 'lucide-react';

const SCOPE_TABS = [
  { id: 'all', label: 'All Agents' },
  { id: 'local', label: 'Local Dispatch' },
  { id: 'interstate', label: 'Inter-State / Travel' },
];

const VEHICLE_OPTIONS = [
  { id: 'all', label: 'Any Vehicle' },
  { id: 'bike', label: 'Bike' },
  { id: 'car', label: 'Car' },
  { id: 'van', label: 'Van' },
  { id: 'bus-waybill', label: 'Bus / Waybill' },
  { id: 'truck', label: 'Truck' },
];

export default function LogisticsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [stateFilter, setStateFilter] = useState(() => searchParams.get('state') || '');
  const [destFilter, setDestFilter] = useState(() => searchParams.get('to') || '');
  const [scope, setScope] = useState(() => searchParams.get('scope') || 'all');
  const [vehicle, setVehicle] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState(true);
  const [settings, setSettings] = useState(null);
  const [partners, setPartners] = useState([]);
  const [coveredStates, setCoveredStates] = useState([]);
  const [totalGlobal, setTotalGlobal] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput.trim()), 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const fetchLogistics = useCallback(async () => {
    setLoading(true);
    try {
      const res = await API.get('/logistics', {
        params: {
          state: stateFilter || undefined,
          destinationState: destFilter || undefined,
          scope: scope !== 'all' ? scope : undefined,
          vehicle: vehicle !== 'all' ? vehicle : undefined,
          search: debouncedSearch || undefined,
        },
      });
      if (res.data?.success) {
        setEnabled(res.data.enabled !== false);
        setSettings(res.data.settings || null);
        setPartners(res.data.partners || []);
        setCoveredStates(res.data.coveredStates || []);
        setTotalGlobal(res.data.totalActiveGlobal || 0);
      }
    } catch {
      setPartners([]);
    } finally {
      setLoading(false);
    }
  }, [stateFilter, destFilter, scope, vehicle, debouncedSearch]);

  useEffect(() => {
    fetchLogistics();
  }, [fetchLogistics]);

  const clearFilters = () => {
    setStateFilter('');
    setDestFilter('');
    setScope('all');
    setVehicle('all');
    setSearchInput('');
    setDebouncedSearch('');
    setSearchParams({}, { replace: true });
  };

  const hasFilters = Boolean(stateFilter || destFilter || scope !== 'all' || vehicle !== 'all' || debouncedSearch);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-8 space-y-5">
      {/* Compact Hero Header */}
      <section className="bg-white border border-slate-200 rounded-3xl p-5 sm:p-7 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-brand-50 border border-brand-200/80 text-brand-700 text-[11px] font-bold">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>oBuy Vetted Delivery Contacts</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900">
              {settings?.headline || 'Trusted oBuy Logistics'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
              {settings?.subheadline ||
                'Call vetted local dispatch riders and inter-state delivery agents directly to move your items safely.'}
            </p>
          </div>

          <Link
            to="/market"
            className="inline-flex items-center gap-1.5 self-start px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold border border-slate-200 transition shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Market</span>
          </Link>
        </div>

        {/* Dynamic Admin Safety Notice */}
        <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-emerald-50/85 border border-emerald-200 text-xs text-emerald-900 leading-relaxed">
          <ShieldAlert className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <span>
            {settings?.safetyNotice ||
              'oBuy vets partner contacts, while pickup, handling, and delivery fees are agreed directly with the agent. Always verify the item and confirm terms before paying.'}
          </span>
        </div>

        {/* Covered States Quick Chips (auto-populated from live DB agents) */}
        {coveredStates.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
            <span className="text-[11px] font-bold text-slate-400 shrink-0 mr-1">Active in:</span>
            <button
              type="button"
              onClick={() => setStateFilter('')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition shrink-0 cursor-pointer ${
                !stateFilter
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              All ({totalGlobal})
            </button>
            {coveredStates.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStateFilter(stateFilter === st ? '' : st)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition shrink-0 cursor-pointer ${
                  stateFilter === st
                    ? 'bg-brand-600 text-white border-brand-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        )}
      </section>

      {!enabled ? (
        <div className="bg-white border border-slate-200 rounded-3xl p-8 text-center space-y-2">
          <Truck className="w-8 h-8 text-slate-400 mx-auto" />
          <h2 className="text-base font-black text-slate-800">Logistics directory is currently paused</h2>
          <p className="text-xs text-slate-500">Please check back shortly.</p>
        </div>
      ) : (
        <>
          {/* Filter Bar */}
          <section className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search agent, town, park..."
                  className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:outline-none focus:bg-white focus:border-brand-500"
                />
              </div>

              <select
                value={stateFilter}
                onChange={(e) => setStateFilter(e.target.value)}
                aria-label="Pickup State"
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:border-brand-500"
              >
                <option value="">From: Any State</option>
                {NIGERIA_STATES.map((st) => (
                  <option key={st.name} value={st.name}>
                    From {st.label}
                  </option>
                ))}
              </select>

              <select
                value={destFilter}
                onChange={(e) => setDestFilter(e.target.value)}
                aria-label="Destination State"
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:border-brand-500"
              >
                <option value="">Deliver to: Local / Any State</option>
                {NIGERIA_STATES.map((st) => (
                  <option key={st.name} value={st.name}>
                    To {st.label}
                  </option>
                ))}
              </select>

              <select
                value={vehicle}
                onChange={(e) => setVehicle(e.target.value)}
                aria-label="Vehicle Type"
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:border-brand-500"
              >
                {VEHICLE_OPTIONS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {SCOPE_TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setScope(t.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition whitespace-nowrap cursor-pointer ${
                      scope === t.id
                        ? 'bg-brand-600 text-white border-brand-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {hasFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="inline-flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
              )}
            </div>
          </section>

          {/* Results Grid */}
          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="h-44 rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
                  <div className="h-5 w-44 rounded obuy-shimmer" />
                  <div className="h-3.5 w-2/3 rounded obuy-shimmer" />
                  <div className="h-3.5 w-1/2 rounded obuy-shimmer" />
                  <div className="h-10 w-full rounded-xl obuy-shimmer mt-4" />
                </div>
              ))}
            </div>
          ) : partners.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {partners.map((partner) => (
                <LogisticsPartnerCard key={partner._id} partner={partner} />
              ))}
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-3xl p-8 sm:p-10 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-brand-50 border border-brand-200 text-brand-600 flex items-center justify-center mx-auto">
                <Truck className="w-6 h-6" />
              </div>
              <h2 className="text-base font-black text-slate-900">
                {totalGlobal === 0
                  ? 'Trusted logistics agents are coming online soon'
                  : 'No logistics agents match these filters'}
              </h2>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                {totalGlobal === 0
                  ? 'Our team is adding verified local riders and inter-state delivery agents. Check back soon or meet at a safe public spot.'
                  : 'Try clearing the destination or vehicle filter to view all available oBuy vetted agents.'}
              </p>
              {hasFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition cursor-pointer"
                >
                  Show All Agents
                </button>
              )}
              {settings?.onboardingContact && (
                <div className="pt-3 border-t border-slate-100 max-w-md mx-auto">
                  <p className="text-[11px] text-slate-500">
                    Are you a trusted dispatch rider or waybill agent? Reach oBuy to get vetted:{' '}
                    <span className="font-bold text-slate-800 inline-flex items-center gap-1">
                      <Phone className="w-3 h-3 text-brand-600" />
                      {settings.onboardingContact}
                    </span>
                  </p>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
