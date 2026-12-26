import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Mail, Send, FlaskConical, RefreshCw, Loader2, History } from 'lucide-react';
import API from '../../services/api';
import ConfirmModal from '../ConfirmModal';

const INITIAL = { title: '', body: '', url: '', buttonLabel: '', channel: 'push' };
const CHANNELS = [
  { id: 'push', label: 'Push notification' },
  { id: 'email', label: 'Email' },
  { id: 'both', label: 'Push and email' },
];
const panel = 'bg-white border border-slate-200 rounded-2xl';
const input = 'w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-brand-500 disabled:opacity-60';
const secondary = 'inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer';

const newId = () => {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '-' + Math.random().toString(36).slice(2);
};

const statusLabel = {
  sending: 'Sending',
  completed: 'Completed',
  completed_with_errors: 'Completed with errors',
  failed: 'Failed',
  interrupted: 'Interrupted',
};
const statusStyle = {
  sending: 'bg-blue-50 text-blue-700',
  completed: 'bg-emerald-50 text-emerald-700',
  completed_with_errors: 'bg-amber-50 text-amber-700',
  failed: 'bg-rose-50 text-rose-700',
  interrupted: 'bg-rose-50 text-rose-700',
};

function selectedCounts(counts, channel) {
  const push = channel === 'push' || channel === 'both';
  const email = channel === 'email' || channel === 'both';
  return {
    pushUsers: push ? counts?.pushUsers || 0 : 0,
    pushDevices: push ? counts?.pushDevices || 0 : 0,
    emailUsers: email ? counts?.emailUsers || 0 : 0,
  };
}

function describeCounts(c, channel) {
  const parts = [];
  if (channel !== 'email') parts.push(c.pushUsers + (c.pushUsers === 1 ? ' push user (' : ' push users (') + c.pushDevices + (c.pushDevices === 1 ? ' device)' : ' devices)'));
  if (channel !== 'push') parts.push(c.emailUsers + (c.emailUsers === 1 ? ' email recipient' : ' email recipients'));
  return parts.join(' and ');
}

function Results({ item }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
      {item.channel !== 'email' && (
        <span>
          Push: <strong>{item.push?.sent || 0}</strong> sent, <strong>{item.push?.failed || 0}</strong> failed
          {item.push?.expired > 0 && ' (' + item.push.expired + ' expired)'}
        </span>
      )}
      {item.channel !== 'push' && (
        <span>
          Email: <strong>{item.email?.sent || 0}</strong> sent, <strong>{item.email?.failed || 0}</strong> failed
        </span>
      )}
    </div>
  );
}

export default function BroadcastPanel() {
  const [form, setForm] = useState(INITIAL);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lastResult, setLastResult] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [preview, setPreview] = useState('push');
  const [darkPreview, setDarkPreview] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshStatus, setRefreshStatus] = useState('');
  const refreshRef = useRef(false);
  const loadSeq = useRef(0);
  const refreshTimer = useRef(null);
  const busyRef = useRef(false);
  const pendingRef = useRef(null);
  const testPendingRef = useRef(null);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      const res = await API.get('/admin/broadcasts', {
        skipDedupe: true,
        params: { _: Date.now() + '-' + seq },
        headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
        adapter: 'fetch',
        fetchOptions: { cache: 'no-store' },
      });
      if (!res.data?.success || !res.data.counts || !Array.isArray(res.data.history)) {
        throw new Error('Invalid broadcast response');
      }
      if (seq === loadSeq.current) {
        setData(res.data);
        setLastResult((prev) => {
          if (!prev) return prev;
          return res.data.history.find((h) => h._id === prev._id) || prev;
        });
      }
      return res.data;
    } catch (err) {
      if (seq === loadSeq.current) {
        setError(err.response?.data?.message || 'Could not load broadcast information. Please try again.');
      }
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const refresh = async () => {
    if (refreshRef.current) return;
    refreshRef.current = true;
    clearTimeout(refreshTimer.current);
    setRefreshing(true);
    setRefreshStatus('');
    setError('');
    try {
      const result = await load();
      setRefreshStatus(result ? 'Updated' : 'Refresh failed. Please try again.');
      refreshTimer.current = setTimeout(() => setRefreshStatus(''), 3000);
    } finally {
      refreshRef.current = false;
      setRefreshing(false);
    }
  };

  useEffect(() => () => {
    clearTimeout(refreshTimer.current);
    loadSeq.current++;
  }, []);

  useEffect(() => { load(); }, [load]);

  const sending = Boolean(data?.history?.some((h) => h.status === 'sending'));
  useEffect(() => {
    if (!sending) return undefined;
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, [sending, load]);

  const update = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (key === 'channel') setPreview(value === 'email' ? 'email' : 'push');
  };

  const validate = () => {
    if (!form.title.trim() || !form.body.trim()) return 'Enter a title and a message.';
    if ([form.title, form.body, form.buttonLabel].some((v) => v.includes('\u2014'))) {
      return 'Replace em dashes with a comma, colon, or hyphen.';
    }
    const url = form.url.trim();
    if (url) {
      const internal = url.startsWith('/') && !url.startsWith('//');
      let valid = internal && !/[\s\\]/.test(url);
      if (!internal) {
        try {
          const parsed = new URL(url);
          valid = parsed.protocol === 'https:' && !parsed.username && !parsed.password && !/[\s\\]/.test(url);
        } catch { valid = false; }
      }
      if (!valid) return 'Enter a valid HTTPS link or an oBuy path such as /market.';
    } else if (form.buttonLabel.trim()) {
      return 'Add a link or remove the button label.';
    }
    return '';
  };

  const payload = () => ({
    title: form.title.trim(),
    body: form.body.trim(),
    url: form.url.trim(),
    buttonLabel: form.buttonLabel.trim(),
    channel: form.channel,
  });

  const sendTest = async () => {
    if (busyRef.current) return;
    const problem = validate();
    if (problem) { setError(problem); return; }
    busyRef.current = true;
    setBusy('test');
    setError('');
    setNotice('');
    const body = payload();
    const serialized = JSON.stringify(body);
    if (!testPendingRef.current || testPendingRef.current.serialized !== serialized) {
      testPendingRef.current = { serialized, id: newId() };
    }
    try {
      const res = await API.post('/admin/broadcasts/test', { ...body, requestId: testPendingRef.current.id });
      testPendingRef.current = null;
      setLastResult(res.data.broadcast);
      setNotice('Test finished. It was sent only to your admin account.');
      await load();
    } catch (err) {
      if (err.response && err.response.status < 500) testPendingRef.current = null;
      setError(err.response?.data?.message || 'Could not confirm the test result. Check the history before trying again.');
      await load();
    } finally {
      busyRef.current = false;
      setBusy('');
    }
  };

  const openConfirmation = async () => {
    if (busyRef.current) return;
    const problem = validate();
    if (problem) { setError(problem); return; }
    busyRef.current = true;
    setBusy('confirm');
    setError('');
    setNotice('');
    try {
      const fresh = await load();
      if (!fresh) return;
      const body = payload();
      const counts = selectedCounts(fresh.counts, body.channel);
      if (!counts.pushDevices && !counts.emailUsers) {
        setError('There are no eligible recipients for the selected channel.');
        return;
      }
      const serialized = JSON.stringify({ body, counts });
      if (!pendingRef.current || pendingRef.current.serialized !== serialized) {
        pendingRef.current = { serialized, id: newId() };
      }
      setConfirmation({ body, counts, requestId: pendingRef.current.id });
    } finally {
      busyRef.current = false;
      setBusy('');
    }
  };

  const sendAll = async () => {
    if (!confirmation || busyRef.current) return;
    busyRef.current = true;
    setBusy('send');
    setError('');
    try {
      const res = await API.post('/admin/broadcasts', {
        ...confirmation.body,
        requestId: confirmation.requestId,
        expectedCounts: confirmation.counts,
        confirm: true,
      });
      pendingRef.current = null;
      setConfirmation(null);
      setLastResult(res.data.broadcast);
      setNotice(res.data.duplicate ? 'This broadcast was already submitted.' : 'Broadcast started. Results will update in the history below.');
      setForm(INITIAL);
      setPreview('push');
      await load();
    } catch (err) {
      setConfirmation(null);
      if (err.response && err.response.status < 500) pendingRef.current = null;
      setError(err.response?.data?.message || 'Could not confirm whether the broadcast started. Check the history before trying again.');
      await load();
    } finally {
      busyRef.current = false;
      setBusy('');
    }
  };

  const counts = data?.counts;
  const selected = selectedCounts(counts, form.channel);
  const testSelected = selectedCounts(data?.testCounts, form.channel);
  const emailUnavailable = form.channel !== 'push' && data && !data.emailConfigured;
  const locked = Boolean(busy);
  const title = form.title.trim() || 'Your notification title';
  const body = form.body.trim() || 'Your message will appear here.';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg sm:text-xl font-black tracking-tight text-slate-900">Broadcasts</h1>
          <p className="text-xs mt-0.5 text-slate-500">Send announcements from oBuy to your users.</p>
        </div>
        <div className="flex items-center gap-2">
          <span role="status" aria-live="polite" className={'text-xs font-medium ' + (refreshStatus === 'Updated' ? 'text-emerald-700' : 'text-rose-600')}>
            {refreshStatus}
          </span>
          <button type="button" className={secondary + ' relative z-10 min-h-10 touch-manipulation'} onClick={refresh} disabled={locked || refreshing} aria-busy={refreshing}>
            <RefreshCw className={'w-3.5 h-3.5' + (refreshing ? ' animate-spin' : '')} />
            {refreshing ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className={panel + ' p-4 flex items-center gap-3'}>
          <div className="w-10 h-10 rounded-xl bg-brand-50 text-brand-700 flex items-center justify-center shrink-0"><Bell className="w-5 h-5" /></div>
          <div>
            <p className="text-xl font-black text-slate-900">{counts ? counts.pushUsers : '-'}</p>
            <p className="text-xs text-slate-500">Push users{counts ? ' on ' + counts.pushDevices + (counts.pushDevices === 1 ? ' device' : ' devices') : ''}</p>
          </div>
        </div>
        <div className={panel + ' p-4 flex items-center gap-3'}>
          <div className="w-10 h-10 rounded-xl bg-brand-50 text-brand-700 flex items-center justify-center shrink-0"><Mail className="w-5 h-5" /></div>
          <div>
            <p className="text-xl font-black text-slate-900">{counts ? counts.emailUsers : '-'}</p>
            <p className="text-xs text-slate-500">Verified email recipients</p>
          </div>
        </div>
      </div>

      {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">{error}</div>}
      {notice && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 space-y-1">
          <p className="font-bold">{notice}</p>
          {lastResult && <Results item={lastResult} />}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
        <form
          className={panel + ' p-4 sm:p-5 space-y-4 min-w-0'}
          onSubmit={(e) => { e.preventDefault(); openConfirmation(); }}
        >
          <h2 className="text-sm font-black text-slate-900">Compose broadcast</h2>
          <fieldset disabled={locked} className="space-y-4 min-w-0">
            <div>
              <span className="block text-xs font-bold text-slate-700 mb-1.5">Channel</span>
              <div className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-2">
                {CHANNELS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={form.channel === c.id}
                    onClick={() => update('channel', c.id)}
                    className={'px-2 py-2.5 rounded-xl border text-xs font-bold transition cursor-pointer ' + (
                      form.channel === c.id ? 'bg-slate-900 border-slate-900 text-white' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    )}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              {form.channel === 'both' && <p className="text-xs text-slate-500 mt-1.5">Users with both channels enabled will receive a push notification and an email.</p>}
            </div>

            <div>
              <div className="flex justify-between mb-1.5">
                <label htmlFor="broadcast-title" className="text-xs font-bold text-slate-700">Title</label>
                <span className="text-xs text-slate-400">{form.title.length}/100</span>
              </div>
              <input id="broadcast-title" className={input} maxLength={100} required value={form.title} onChange={(e) => update('title', e.target.value)} placeholder="Happy Boxing Day!" />
            </div>

            <div>
              <div className="flex justify-between mb-1.5">
                <label htmlFor="broadcast-body" className="text-xs font-bold text-slate-700">Message</label>
                <span className="text-xs text-slate-400">{form.body.length}/1000</span>
              </div>
              <textarea id="broadcast-body" className={input + ' resize-y'} rows={5} maxLength={1000} required value={form.body} onChange={(e) => update('body', e.target.value)} placeholder="Write your announcement..." />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="broadcast-url" className="block text-xs font-bold text-slate-700 mb-1.5">Link <span className="font-normal text-slate-400">(optional)</span></label>
                <input id="broadcast-url" className={input} maxLength={500} value={form.url} onChange={(e) => update('url', e.target.value)} placeholder="/market or https://..." />
              </div>
              <div>
                <label htmlFor="broadcast-label" className="block text-xs font-bold text-slate-700 mb-1.5">Email button label <span className="font-normal text-slate-400">(optional)</span></label>
                <input id="broadcast-label" className={input} maxLength={40} value={form.buttonLabel} onChange={(e) => update('buttonLabel', e.target.value)} placeholder="Visit oBuy" />
              </div>
            </div>
            <p className="text-xs text-slate-500">Push notifications open the marketplace if you leave the link empty. Suspended accounts are excluded.</p>
          </fieldset>

          {emailUnavailable && <p className="text-xs text-rose-600">Email delivery is not configured on the server.</p>}

          <div className="border-t border-slate-100 pt-4 space-y-2">
            <div className="flex flex-col sm:flex-row gap-2">
              <button type="button" onClick={sendTest} disabled={locked || loading || !data || emailUnavailable || (!testSelected.pushDevices && !testSelected.emailUsers)} className={secondary + ' sm:flex-1'}>
                {busy === 'test' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FlaskConical className="w-4 h-4" />}
                Send test to me
              </button>
              <button type="submit" disabled={locked || loading || !data || sending || emailUnavailable || (!selected.pushDevices && !selected.emailUsers)} className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer sm:flex-1">
                {busy === 'send' || busy === 'confirm' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                Send to all
              </button>
            </div>
            {data && <p className="text-xs text-slate-500">Test recipients: {describeCounts(testSelected, form.channel)}.</p>}
            {sending && <p className="text-xs text-blue-700">A broadcast is currently sending.</p>}
          </div>
        </form>

        <div className={panel + ' p-4 sm:p-5 space-y-4 min-w-0'}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-black text-slate-900">Live preview</h2>
            <div className="flex gap-1">
              {form.channel === 'both' && ['push', 'email'].map((p) => (
                <button key={p} type="button" onClick={() => setPreview(p)} className={'px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer ' + (preview === p ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600')}>
                  {p === 'push' ? 'Push' : 'Email'}
                </button>
              ))}
              {preview === 'email' && (
                <button type="button" onClick={() => setDarkPreview((v) => !v)} className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-slate-100 text-slate-600 cursor-pointer">
                  {darkPreview ? 'Light mode' : 'Dark mode'}
                </button>
              )}
            </div>
          </div>

          {preview === 'push' ? (
            <div className="rounded-xl bg-slate-900 p-3 sm:p-4">
              <div className="rounded-xl bg-white p-3.5 shadow-sm">
                <div className="flex items-center gap-2 mb-2">
                  <span className="w-5 h-5 rounded-full bg-slate-800 flex items-center justify-center">
                    <img src="/icons/badge-96.png" alt="" className="w-4 h-4" />
                  </span>
                  <span className="text-xs font-medium text-slate-500">oBuy · now</span>
                </div>
                <p className="text-sm font-bold text-slate-900 break-words">{title}</p>
                <p className="text-sm text-slate-600 mt-1 whitespace-pre-wrap break-words">{body}</p>
                <p className="text-xs text-slate-400 mt-2 break-all">Opens {form.url.trim() || '/market'}</p>
              </div>
            </div>
          ) : (
            <div className={'rounded-xl p-1.5 ' + (darkPreview ? 'bg-zinc-950' : 'bg-slate-100')}>
              <div className={'rounded-xl border p-4 break-words ' + (darkPreview ? 'bg-zinc-900 border-zinc-700' : 'bg-white border-slate-200')}>
                <p className={'text-xs mb-3 break-words ' + (darkPreview ? 'text-zinc-400' : 'text-slate-500')}>Subject: {title}</p>
                <p className={'text-lg font-extrabold mb-3 ' + (darkPreview ? 'text-orange-400' : 'text-orange-600')}>oBuy</p>
                <h3 className={'text-xl font-bold leading-tight mb-3 ' + (darkPreview ? 'text-zinc-50' : 'text-slate-900')}>{title}</h3>
                <p className={'text-sm leading-relaxed whitespace-pre-wrap ' + (darkPreview ? 'text-zinc-300' : 'text-slate-600')}>{body}</p>
                {form.url.trim() && <span className="inline-block mt-4 px-5 py-2.5 rounded-lg bg-orange-600 text-white text-sm font-bold">{form.buttonLabel.trim() || 'Visit oBuy'}</span>}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className={panel + ' overflow-hidden'}>
        <div className="px-4 sm:px-5 py-4 border-b border-slate-100 flex items-center gap-2">
          <History className="w-4 h-4 text-slate-500" />
          <h2 className="text-sm font-black text-slate-900">Recent broadcasts</h2>
        </div>
        {loading ? (
          <div className="py-10 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-brand-600" /></div>
        ) : !data?.history?.length ? (
          <p className="px-4 sm:px-5 py-10 text-center text-xs text-slate-500">No broadcasts yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {data.history.map((item) => (
              <li key={item._id} className="px-4 sm:px-5 py-4 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-slate-900 break-words">
                      {item.title}
                      {item.isTest && <span className="ml-2 inline-block px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] align-middle">Test</span>}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {new Date(item.createdAt).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                      {' · '}{CHANNELS.find((c) => c.id === item.channel)?.label}
                      {item.createdBy?.name ? ' · ' + item.createdBy.name : ''}
                    </p>
                  </div>
                  <span className={'px-2 py-1 rounded-full text-[11px] font-bold ' + (statusStyle[item.status] || '')}>{statusLabel[item.status] || item.status}</span>
                </div>
                <p className="text-xs text-slate-600 whitespace-pre-wrap break-words line-clamp-2">{item.body}</p>
                <Results item={item} />
                {item.error && <p className="text-xs text-rose-600">{item.error}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>

      <ConfirmModal
        isOpen={Boolean(confirmation)}
        onClose={() => setConfirmation(null)}
        onConfirm={sendAll}
        title="Send broadcast to all users?"
        message={confirmation ? '"' + confirmation.body.title + '" will be sent to ' + describeCounts(confirmation.counts, confirmation.body.channel) + '. This cannot be undone.' : ''}
        confirmText="Send broadcast"
        variant="primary"
        icon={Send}
        loading={busy === 'send'}
      />
    </div>
  );
}
