import React, { useState, useEffect, useRef } from 'react';
import API, { resolveMediaUrl } from '../../services/api';
import ResponsiveSheet from '../ResponsiveSheet';
import { NIGERIA_STATES } from '../../shared/nigeria';
import {
  Truck,
  Plus,
  Trash2,
  Upload,
  Loader2,
  X,
  Lock,
  Phone,
  MapPin,
} from 'lucide-react';

const VEHICLE_CHOICES = [
  { id: 'bike', label: 'Bike' },
  { id: 'car', label: 'Car' },
  { id: 'van', label: 'Van' },
  { id: 'bus-waybill', label: 'Bus / Waybill' },
  { id: 'truck', label: 'Truck' },
];

const EMPTY_FORM = {
  name: '',
  contactPerson: '',
  avatar: '',
  badgeLabel: 'oBuy Vetted',
  bio: '',
  phone: '',
  secondaryPhone: '',
  whatsapp: '',
  officeAddress: '',
  email: '',
  instagram: '',
  website: '',
  serviceScope: 'local',
  baseState: 'Edo',
  baseLga: '',
  baseCity: '',
  coverageAreasText: '',
  travelStates: [],
  nationwide: false,
  routes: [],
  vehicleTypes: ['bike'],
  priceGuide: '',
  workingHours: '',
  notes: '',
  isActive: true,
  isFeatured: false,
  priority: 0,
  internalNotes: '',
};

const partnerToForm = (p) => {
  if (!p) return { ...EMPTY_FORM };
  return {
    name: p.name || '',
    contactPerson: p.contactPerson || '',
    avatar: p.avatar || '',
    badgeLabel: p.badgeLabel || 'oBuy Vetted',
    bio: p.bio || '',
    phone: p.contacts?.phone || '',
    secondaryPhone: p.contacts?.secondaryPhone || '',
    whatsapp: p.contacts?.whatsapp || '',
    officeAddress: p.contacts?.officeAddress || '',
    email: p.contacts?.email || '',
    instagram: p.contacts?.instagram || '',
    website: p.contacts?.website || '',
    serviceScope: p.serviceScope || 'local',
    baseState: p.baseState || 'Edo',
    baseLga: p.baseLga || '',
    baseCity: p.baseCity || '',
    coverageAreasText: Array.isArray(p.coverageAreas) ? p.coverageAreas.join(', ') : '',
    travelStates: Array.isArray(p.travelStates) ? p.travelStates : [],
    nationwide: Boolean(p.nationwide),
    routes: Array.isArray(p.routes) ? p.routes.map((r) => ({ ...r })) : [],
    vehicleTypes: Array.isArray(p.vehicleTypes) && p.vehicleTypes.length ? p.vehicleTypes : ['bike'],
    priceGuide: p.priceGuide || '',
    workingHours: p.workingHours || '',
    notes: p.notes || '',
    isActive: p.isActive !== false,
    isFeatured: Boolean(p.isFeatured),
    priority: Number(p.priority) || 0,
    internalNotes: p.internalNotes || '',
  };
};

export default function LogisticsPartnerModal({ open, onClose, partner = null, onSaved }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef(null);

  useEffect(() => {
    if (open) {
      setForm(partnerToForm(partner));
      setError('');
    }
  }, [open, partner]);

  const selectedStateObj = NIGERIA_STATES.find((s) => s.name === form.baseState);
  const lgasForState = selectedStateObj?.lgas || [];

  const updateField = (key, val) => setForm((prev) => ({ ...prev, [key]: val }));

  const toggleVehicle = (vid) => {
    setForm((prev) => {
      const has = prev.vehicleTypes.includes(vid);
      const next = has ? prev.vehicleTypes.filter((v) => v !== vid) : [...prev.vehicleTypes, vid];
      return { ...prev, vehicleTypes: next.length ? next : ['bike'] };
    });
  };

  const toggleTravelState = (stName) => {
    setForm((prev) => {
      const has = prev.travelStates.includes(stName);
      return {
        ...prev,
        travelStates: has
          ? prev.travelStates.filter((s) => s !== stName)
          : [...prev.travelStates, stName],
      };
    });
  };

  const addRouteRow = () => {
    setForm((prev) => ({
      ...prev,
      routes: [
        ...prev.routes,
        { fromState: prev.baseState || 'Lagos', fromCity: prev.baseCity || '', toState: '', toCity: '', eta: '', priceHint: '' },
      ],
    }));
  };

  const updateRouteRow = (idx, key, val) => {
    setForm((prev) => ({
      ...prev,
      routes: prev.routes.map((row, i) => (i === idx ? { ...row, [key]: val } : row)),
    }));
  };

  const removeRouteRow = (idx) => {
    setForm((prev) => ({
      ...prev,
      routes: prev.routes.filter((_, i) => i !== idx),
    }));
  };

  const handleAvatarUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAvatar(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('images', file);
      const res = await API.post('/upload?purpose=avatar', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const url = res.data?.images?.[0]?.url || res.data?.image?.url || res.data?.url || '';
      if (url) updateField('avatar', url);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not upload photo.');
    } finally {
      setUploadingAvatar(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!form.name.trim()) {
      setError('Please enter the logistics agent or company name.');
      return;
    }
    if (!form.phone.trim() || form.phone.replace(/\D/g, '').length < 7) {
      setError('Please enter a valid primary phone number.');
      return;
    }

    const payload = {
      name: form.name.trim(),
      contactPerson: form.contactPerson.trim(),
      avatar: form.avatar.trim(),
      badgeLabel: form.badgeLabel.trim() || 'oBuy Vetted',
      bio: form.bio.trim(),
      contacts: {
        phone: form.phone.trim(),
        secondaryPhone: form.secondaryPhone.trim(),
        whatsapp: form.whatsapp.trim(),
        officeAddress: form.officeAddress.trim(),
        email: form.email.trim(),
        instagram: form.instagram.trim(),
        website: form.website.trim(),
      },
      serviceScope: form.serviceScope,
      baseState: form.baseState,
      baseLga: form.baseLga,
      baseCity: form.baseCity.trim(),
      coverageAreas: form.coverageAreasText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      travelStates: form.serviceScope === 'local' ? [] : form.travelStates,
      nationwide: form.serviceScope === 'local' ? false : form.nationwide,
      routes: form.serviceScope === 'local' ? [] : form.routes.filter((r) => r.toState || r.toCity),
      vehicleTypes: form.vehicleTypes,
      priceGuide: form.priceGuide.trim(),
      workingHours: form.workingHours.trim(),
      notes: form.notes.trim(),
      isActive: form.isActive,
      isFeatured: form.isFeatured,
      priority: Number(form.priority) || 0,
      internalNotes: form.internalNotes.trim(),
    };

    setSaving(true);
    try {
      const res = partner?._id
        ? await API.put(`/admin/logistics/${partner._id}`, payload)
        : await API.post('/admin/logistics', payload);
      if (res.data?.success) {
        onSaved?.(res.data.partner);
        onClose();
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save logistics partner.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ResponsiveSheet
      open={open}
      onClose={onClose}
      title={partner?._id ? `Edit ${partner.name}` : 'Add Trusted Logistics Agent'}
      description="Changes go live immediately across /logistics, physical goods listings, and chat"
      maxWidth="max-w-2xl"
      bodyClassName="px-4 sm:px-6 pt-3 pb-6"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
            {error}
          </div>
        )}

        {/* Section 1: Identity & Photo */}
        <div className="space-y-3">
          <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-400">
            1. Agent Identity
          </h4>

          <div className="flex items-center gap-3">
            <div className="w-14 h-14 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center overflow-hidden shrink-0">
              {form.avatar ? (
                <img
                  src={resolveMediaUrl(form.avatar)}
                  alt="Logo"
                  className="w-full h-full object-cover"
                />
              ) : (
                <Truck className="w-6 h-6 text-slate-400" />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                onChange={handleAvatarUpload}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploadingAvatar}
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold border border-slate-200 cursor-pointer disabled:opacity-50"
              >
                {uploadingAvatar ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>{form.avatar ? 'Change Photo' : 'Upload Logo / Photo'}</span>
              </button>
              {form.avatar && (
                <button
                  type="button"
                  onClick={() => updateField('avatar', '')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-rose-600 hover:bg-rose-50 text-xs font-bold cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Agent / Company Name *
              </label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => updateField('name', e.target.value)}
                placeholder="e.g. Swift Benin Dispatch"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-brand-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Contact Person (Optional)
              </label>
              <input
                type="text"
                value={form.contactPerson}
                onChange={(e) => updateField('contactPerson', e.target.value)}
                placeholder="e.g. Mr. Chidi"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-brand-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Badge Label</label>
              <input
                type="text"
                value={form.badgeLabel}
                onChange={(e) => updateField('badgeLabel', e.target.value)}
                placeholder="oBuy Vetted"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-brand-500"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Working Hours (Optional)
              </label>
              <input
                type="text"
                value={form.workingHours}
                onChange={(e) => updateField('workingHours', e.target.value)}
                placeholder="e.g. Mon-Sat, 8am - 6pm"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-brand-500"
              />
            </div>
          </div>
        </div>

        {/* Section 2: Direct Call & Contact Channels */}
        <div className="space-y-3 pt-3 border-t border-slate-100">
          <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Phone className="w-3.5 h-3.5" />
            2. Contact Information (Call-First)
          </h4>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Primary Phone Number *
              </label>
              <input
                type="tel"
                required
                value={form.phone}
                onChange={(e) => updateField('phone', e.target.value)}
                placeholder="e.g. 0803 123 4567"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold focus:outline-none focus:border-brand-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Alternate Phone (Optional)
              </label>
              <input
                type="tel"
                value={form.secondaryPhone}
                onChange={(e) => updateField('secondaryPhone', e.target.value)}
                placeholder="Optional backup line"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-brand-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                WhatsApp Number (Optional)
              </label>
              <input
                type="tel"
                value={form.whatsapp}
                onChange={(e) => updateField('whatsapp', e.target.value)}
                placeholder="Leave blank if Call-only"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-brand-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Office / Motor Park Address (Optional)
              </label>
              <input
                type="text"
                value={form.officeAddress}
                onChange={(e) => updateField('officeAddress', e.target.value)}
                placeholder="e.g. Ring Road Park, Benin City"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-brand-500"
              />
            </div>
          </div>
        </div>

        {/* Section 3: Location & Inter-State Coverage */}
        <div className="space-y-3 pt-3 border-t border-slate-100">
          <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5" />
            3. Coverage & Travel Routes
          </h4>

          <div className="grid grid-cols-3 gap-2">
            {[
              { id: 'local', label: 'Local Only' },
              { id: 'interstate', label: 'Inter-State Travel' },
              { id: 'both', label: 'Local & Inter-State' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => updateField('serviceScope', opt.id)}
                className={`py-2 px-2 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                  form.serviceScope === opt.id
                    ? 'bg-brand-600 text-white border-brand-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Base State *</label>
              <select
                value={form.baseState}
                onChange={(e) => {
                  updateField('baseState', e.target.value);
                  updateField('baseLga', '');
                }}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white focus:outline-none focus:border-brand-500"
              >
                {NIGERIA_STATES.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Base LGA</label>
              <select
                value={form.baseLga}
                onChange={(e) => updateField('baseLga', e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white focus:outline-none focus:border-brand-500"
              >
                <option value="">Any / All LGAs</option>
                {lgasForState.map((lga) => (
                  <option key={lga} value={lga}>
                    {lga}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Base Town / City</label>
              <input
                type="text"
                value={form.baseCity}
                onChange={(e) => updateField('baseCity', e.target.value)}
                placeholder="e.g. Benin City, Ekpoma"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-brand-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Local Towns / Areas Covered (comma-separated)
            </label>
            <input
              type="text"
              value={form.coverageAreasText}
              onChange={(e) => updateField('coverageAreasText', e.target.value)}
              placeholder="e.g. Ugbowo, GRA, Ring Road, Ekpoma, Uromi"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-brand-500"
            />
          </div>

          {form.serviceScope !== 'local' && (
            <div className="space-y-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
              <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.nationwide}
                  onChange={(e) => updateField('nationwide', e.target.checked)}
                  className="rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                />
                <span>Covers Nationwide (all 36 states + FCT)</span>
              </label>

              <div>
                <p className="text-[11px] font-bold text-slate-600 mb-1.5">
                  States this agent travels to (tap to toggle):
                </p>
                <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto p-1">
                  {NIGERIA_STATES.map((s) => {
                    const active = form.travelStates.includes(s.name);
                    return (
                      <button
                        key={s.name}
                        type="button"
                        onClick={() => toggleTravelState(s.name)}
                        className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition cursor-pointer ${
                          active
                            ? 'bg-brand-600 text-white border-brand-600'
                            : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        {s.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Explicit Route Corridors */}
              <div className="space-y-2 pt-2 border-t border-slate-200/80">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-bold text-slate-700">
                    Specific Travel Corridors (Optional)
                  </p>
                  <button
                    type="button"
                    onClick={addRouteRow}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-bold text-slate-800 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Route</span>
                  </button>
                </div>

                {form.routes.map((rt, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-2 sm:grid-cols-5 gap-2 p-2.5 bg-white rounded-xl border border-slate-200 items-center"
                  >
                    <select
                      value={rt.fromState || ''}
                      onChange={(e) => updateRouteRow(idx, 'fromState', e.target.value)}
                      className="px-2 py-1.5 rounded-lg border border-slate-200 text-[11px]"
                    >
                      <option value="">From State</option>
                      {NIGERIA_STATES.map((s) => (
                        <option key={s.name} value={s.name}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={rt.toState || ''}
                      onChange={(e) => updateRouteRow(idx, 'toState', e.target.value)}
                      className="px-2 py-1.5 rounded-lg border border-slate-200 text-[11px]"
                    >
                      <option value="">To State</option>
                      {NIGERIA_STATES.map((s) => (
                        <option key={s.name} value={s.name}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={rt.toCity || ''}
                      onChange={(e) => updateRouteRow(idx, 'toCity', e.target.value)}
                      placeholder="Dest. city"
                      className="px-2 py-1.5 rounded-lg border border-slate-200 text-[11px]"
                    />
                    <input
                      type="text"
                      value={rt.eta || ''}
                      onChange={(e) => updateRouteRow(idx, 'eta', e.target.value)}
                      placeholder="ETA (e.g. Same day)"
                      className="px-2 py-1.5 rounded-lg border border-slate-200 text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() => removeRouteRow(idx)}
                      className="inline-flex items-center justify-center p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                      aria-label="Remove route"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Section 4: Vehicles, Rates & Visibility */}
        <div className="space-y-3 pt-3 border-t border-slate-100">
          <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-400">
            4. Fleet, Pricing & Admin Controls
          </h4>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">Vehicles Available</label>
            <div className="flex flex-wrap gap-1.5">
              {VEHICLE_CHOICES.map((v) => {
                const on = form.vehicleTypes.includes(v.id);
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => toggleVehicle(v.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                      on
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {v.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Price Guide (Optional)
              </label>
              <input
                type="text"
                value={form.priceGuide}
                onChange={(e) => updateField('priceGuide', e.target.value)}
                placeholder="e.g. From ₦1,500 within town"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-brand-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Priority Order (higher appears first)
              </label>
              <input
                type="number"
                value={form.priority}
                onChange={(e) => updateField('priority', e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-brand-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Short Bio / Public Description (Optional)
            </label>
            <textarea
              rows={2}
              value={form.bio}
              onChange={(e) => updateField('bio', e.target.value)}
              placeholder="e.g. Reliable dispatch for phones, electronics, and bulky packages..."
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-brand-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-5 pt-1">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => updateField('isActive', e.target.checked)}
                className="rounded border-slate-300 text-brand-600"
              />
              <span>Active (visible to users)</span>
            </label>

            <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isFeatured}
                onChange={(e) => updateField('isFeatured', e.target.checked)}
                className="rounded border-slate-300 text-brand-600"
              />
              <span>Featured Top Partner</span>
            </label>
          </div>

          {/* Private Admin-Only Internal Notes */}
          <div className="p-3 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-1.5">
            <label className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
              <Lock className="w-3.5 h-3.5 text-amber-700" />
              <span>Private Admin Notes (never shown publicly)</span>
            </label>
            <textarea
              rows={2}
              value={form.internalNotes}
              onChange={(e) => updateField('internalNotes', e.target.value)}
              placeholder="ID verification details, guarantor, owner referral notes..."
              className="w-full px-3 py-2 rounded-xl bg-white border border-amber-200 text-xs focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{partner?._id ? 'Save Changes' : 'Publish Logistics Agent'}</span>
          </button>
        </div>
      </form>
    </ResponsiveSheet>
  );
}
