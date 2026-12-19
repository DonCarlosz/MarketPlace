import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import API from '../services/api';
import { NIGERIA_STATES } from '../shared/nigeria';
import LogisticsPartnerCard from '../components/logistics/LogisticsPartnerCard';
import PullToRefresh from '../components/PullToRefresh';
import {
  Truck,
  Search,
  ShieldAlert,
  Phone,
  RotateCcw,
  ArrowLeft,
} from 'lucide-react';

const SCOPE_TABS = [
  { id: 'all', label: 'All' },
  { id: 'local', label: 'Local' },
  { id: 'interstate', label: 'Inter-State' },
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
  const [areaFilter, setAreaFilter] = useState(() => searchParams.get('area') || searchParams.get('lga') || '');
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
  const [coveredAreasByState, setCoveredAreasByState] = useState({});
  const [totalGlobal, setTotalGlobal] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput.trim()), 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const handleStateChange = (nextState) => {
    setStateFilter(nextState);
    setAreaFilter('');
  };

  const selectedStateObj = NIGERIA_STATES.find((s) => s.name === stateFilter);
  const publishedAreasForState = stateFilter ? coveredAreasByState[stateFilter] || [] : [];
  const publishedAreaKeys = new Set(publishedAreasForState.map((a) => a.toLowerCase()));
  const remainingLgasForState = (selectedStateObj?.lgas || []).filter(
    (lga) => !publishedAreaKeys.has(lga.toLowerCase())
  );

  const fetchLogistics = useCallback(
    async ({ silent = false, forceFresh = false } = {}) => {
      if (!silent) setLoading(true);
      try {
        const params = {
          state: stateFilter || undefined,
          area: areaFilter || undefined,
          destinationState: destFilter || undefined,
          scope: scope !== 'all' ? scope : undefined,
          vehicle: vehicle !== 'all' ? vehicle : undefined,
          search: debouncedSearch || undefined,
        };
        if (forceFresh) params._t = Date.now();
        const res = await API.get('/logistics', {
          params,
          ...(forceFresh ? { skipDedupe: true } : {}),
        });
        if (res.data?.success) {
          setEnabled(res.data.enabled !== false);
          setSettings(res.data.settings || null);
          setPartners(res.data.partners || []);
          setCoveredStates(res.data.coveredStates || []);
          setCoveredAreasByState(res.data.coveredAreasByState || {});
          setTotalGlobal(res.data.totalActiveGlobal || 0);
        }
      } catch (err) {
        if (forceFresh) throw err;
        setPartners([]);
      } finally {
        setLoading(false);
      }
    },
    [stateFilter, areaFilter, destFilter, scope, vehicle, debouncedSearch]
  );

  useEffect(() => {
    fetchLogistics();
  }, [fetchLogistics]);

  const clearFilters = () => {
    setStateFilter('');
    setAreaFilter('');
    setDestFilter('');
    setScope('all');
    setVehicle('all');
    setSearchInput('');
    setDebouncedSearch('');
    setSearchParams({}, { replace: true });
  };

  const hasFilters = Boolean(
    stateFilter || areaFilter || destFilter || scope !== 'all' || vehicle !== 'all' || debouncedSearch
  );

  return (
    <PullToRefresh onRefresh={() => fetchLogistics({ silent: true, forceFresh: true })}>
      <div className="min-h-screen bg-slate-50 pb-10 w-full">
        {/* Edge-to-Edge Header Band (matches FavoritesPage & HomePage rhythm) */}
        <section className="bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 py-5 sm:py-6">
          <div className="max-w-7xl mx-auto space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="space-y-1">
                <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900">
                  {settings?.headline || 'Trusted oBuy Logistics'}
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 max-w-2xl">
                  {settings?.subheadline ||
                    'Call local dispatch riders and inter-state delivery agents directly.'}
                </p>
              </div>

              <Link
                to="/market"
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-bold transition shrink-0 self-start sm:self-auto"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Explore Market</span>
              </Link>
            </div>

            {/* Covered States Quick Strip */}
            {coveredStates.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
                <button
                  type="button"
                  onClick={() => handleStateChange('')}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold border transition shrink-0 cursor-pointer ${
                    !stateFilter
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  All ({totalGlobal})
                </button>
                {coveredStates.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => handleStateChange(stateFilter === st ? '' : st)}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold border transition shrink-0 cursor-pointer ${
                      stateFilter === st
                        ? 'bg-brand-600 text-white border-brand-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            )}

            {/* Quick Town / Area Strip for Selected State (e.g. Abraka, Warri, Asaba inside Delta) */}
            {stateFilter && publishedAreasForState.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => setAreaFilter('')}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition shrink-0 cursor-pointer ${
                    !areaFilter
                      ? 'bg-slate-800 text-white border-slate-800'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  All of {selectedStateObj?.label || stateFilter}
                </button>
                {publishedAreasForState.map((areaName) => (
                  <button
                    key={areaName}
                    type="button"
                    onClick={() => setAreaFilter(areaFilter === areaName ? '' : areaName)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition shrink-0 cursor-pointer ${
                      areaFilter === areaName
                        ? 'bg-brand-50 text-brand-700 border-brand-300'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {areaName}
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        {!enabled ? (
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6">
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-2.5">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                <Truck className="w-6 h-6" />
              </div>
              <h2 className="text-sm font-bold text-slate-900">Logistics directory is currently paused</h2>
              <p className="text-xs text-slate-500">Please check back shortly.</p>
            </div>
          </div>
        ) : (
          <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 space-y-5">
            {/* Compact Filter Panel */}
            <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 space-y-3">
              <div
                className={`grid grid-cols-1 sm:grid-cols-2 ${
                  stateFilter ? 'lg:grid-cols-5' : 'lg:grid-cols-4'
                } gap-2.5`}
              >
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Search agent, town, park..."
                    className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-brand-500 transition"
                  />
                </div>

                <select
                  value={stateFilter}
                  onChange={(e) => handleStateChange(e.target.value)}
                  aria-label="Pickup State"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 focus:bg-white focus:outline-none focus:border-brand-500 transition"
                >
                  <option value="">Pickup: Any State</option>
                  {NIGERIA_STATES.map((st) => (
                    <option key={st.name} value={st.name}>
                      Pickup: {st.label}
                    </option>
                  ))}
                </select>

                {stateFilter && (
                  <select
                    value={areaFilter}
                    onChange={(e) => setAreaFilter(e.target.value)}
                    aria-label="Pickup Town or LGA"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 focus:bg-white focus:outline-none focus:border-brand-500 transition"
                  >
                    <option value="">All towns / LGAs in {selectedStateObj?.label || stateFilter}</option>
                    {publishedAreasForState.length > 0 && (
                      <optgroup label="Active Towns & Areas">
                        {publishedAreasForState.map((areaName) => (
                          <option key={`pub-${areaName}`} value={areaName}>
                            {areaName}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {remainingLgasForState.length > 0 && (
                      <optgroup label={`All LGAs in ${selectedStateObj?.label || stateFilter}`}>
                        {remainingLgasForState.map((lgaName) => (
                          <option key={`lga-${lgaName}`} value={lgaName}>
                            {lgaName}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                )}

                <select
                  value={destFilter}
                  onChange={(e) => setDestFilter(e.target.value)}
                  aria-label="Deliver To State"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 focus:bg-white focus:outline-none focus:border-brand-500 transition"
                >
                  <option value="">Deliver To: Local / Any State</option>
                  {NIGERIA_STATES.map((st) => (
                    <option key={st.name} value={st.name}>
                      Deliver To: {st.label}
                    </option>
                  ))}
                </select>

                <select
                  value={vehicle}
                  onChange={(e) => setVehicle(e.target.value)}
                  aria-label="Vehicle Type"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 focus:bg-white focus:outline-none focus:border-brand-500 transition"
                >
                  {VEHICLE_OPTIONS.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {SCOPE_TABS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setScope(t.id)}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-bold border transition whitespace-nowrap cursor-pointer ${
                        scope === t.id
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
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
                    className="inline-flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-slate-900 cursor-pointer shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset</span>
                  </button>
                )}
              </div>
            </div>

            {/* Agent Directory Grid */}
            {loading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3"
                  >
                    <div className="h-4 w-44 rounded obuy-shimmer" />
                    <div className="h-3.5 w-2/3 rounded obuy-shimmer" />
                    <div className="h-9 w-40 rounded-xl obuy-shimmer" />
                  </div>
                ))}
              </div>
            ) : partners.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
                {partners.map((partner) => (
                  <LogisticsPartnerCard key={partner._id} partner={partner} />
                ))}
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 sm:p-12 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                  <Truck className="w-6 h-6" />
                </div>
                <h2 className="text-base font-black text-slate-900">
                  {totalGlobal === 0
                    ? 'Delivery agents are coming online soon'
                    : 'No delivery agents match these filters'}
                </h2>
                <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                  {totalGlobal === 0
                    ? 'Verified local riders and inter-state delivery contacts will appear here once published.'
                    : 'Clear the route or vehicle filter to view all available agents.'}
                </p>
                {hasFilters && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition cursor-pointer"
                    >
                      Show All Agents
                    </button>
                  </div>
                )}
                {settings?.onboardingContact && (
                  <p className="text-[11px] text-slate-500 pt-2">
                    Partner with oBuy:{' '}
                    <span className="font-bold text-slate-800 inline-flex items-center gap-1">
                      <Phone className="w-3 h-3 text-brand-600" />
                      {settings.onboardingContact}
                    </span>
                  </p>
                )}
              </div>
            )}

            {/* Safety Note (matches FavoritesPage bottom safety band) */}
            <div className="p-3.5 rounded-2xl bg-emerald-50/80 border border-emerald-200/80 flex items-start gap-2.5 text-xs text-emerald-900">
              <ShieldAlert className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <span className="leading-relaxed">
                {settings?.safetyNotice ||
                  'Pickup, handling, and delivery fees are agreed directly with the agent. Always verify the item and confirm terms before paying.'}
              </span>
            </div>
          </main>
        )}
      </div>
    </PullToRefresh>
  );
}
