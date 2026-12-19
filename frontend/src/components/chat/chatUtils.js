// WhatsApp-grade formatting, grouping, preview, and sorting utilities for oBuy Chat

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '🤝', '🙏', '🔥'];

export const EDIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

export const formatBubbleTime = (dateInput) => {
  if (!dateInput) return '';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
};

export const isSameCalendarDay = (a, b) => {
  if (!a || !b) return false;
  const da = new Date(a);
  const db = new Date(b);
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  );
};

export const formatDateSeparator = (dateInput) => {
  if (!dateInput) return '';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';

  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);

  if (isSameCalendarDay(d, now)) return 'Today';
  if (isSameCalendarDay(d, yesterday)) return 'Yesterday';

  const diffDays = Math.floor((now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 7) {
    return d.toLocaleDateString([], { weekday: 'long' });
  }
  return d.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
  });
};

export const formatInboxTime = (dateInput) => {
  if (!dateInput) return '';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';

  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);

  if (isSameCalendarDay(d, now)) {
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  if (isSameCalendarDay(d, yesterday)) {
    return 'Yesterday';
  }
  const diffDays = Math.floor((now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 7) {
    return d.toLocaleDateString([], { weekday: 'short' });
  }
  return d.toLocaleDateString([], { month: 'numeric', day: 'numeric' });
};

export const formatLastSeen = (dateInput) => {
  if (!dateInput) return '';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';

  const now = new Date();
  const diffSec = Math.floor((now.getTime() - d.getTime()) / 1000);
  if (diffSec < 60) return 'last seen just now';

  const timeStr = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (isSameCalendarDay(d, now)) {
    return `last seen today at ${timeStr}`;
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameCalendarDay(d, yesterday)) {
    return `last seen yesterday at ${timeStr}`;
  }

  const dateStr = d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `last seen ${dateStr} at ${timeStr}`;
};

export const formatVoiceDuration = (sec) => {
  const safe = Number.isFinite(Number(sec)) && Number(sec) > 0 ? Math.floor(Number(sec)) : 0;
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
};

export const getMessageTickStatus = (msg, currentUserId, otherUserId) => {
  if (!msg) return null;
  if (msg._optimisticStatus === 'sending') return 'sending';
  if (msg._optimisticStatus === 'failed') return 'failed';

  const senderId = (msg.sender?._id || msg.sender?.id || msg.sender)?.toString();
  if (!currentUserId || senderId !== String(currentUserId)) return null;

  const readBy = Array.isArray(msg.readBy) ? msg.readBy.map((id) => (id?._id || id)?.toString()) : [];
  if (otherUserId && readBy.includes(String(otherUserId))) {
    return 'read';
  }
  if (readBy.some((id) => id && id !== String(currentUserId))) {
    return 'read';
  }

  const deliveredTo = Array.isArray(msg.deliveredTo)
    ? msg.deliveredTo.map((id) => (id?._id || id)?.toString())
    : [];
  if (otherUserId && deliveredTo.includes(String(otherUserId))) {
    return 'delivered';
  }
  if (deliveredTo.some((id) => id && id !== String(currentUserId))) {
    return 'delivered';
  }

  return 'sent';
};

export const getMessagePreview = (msg) => {
  if (!msg) return { type: 'text', label: 'Started conversation' };
  if (msg.deletedForEveryone) {
    return { type: 'deleted', label: 'This message was deleted' };
  }
  if (msg.messageType === 'voice') {
    const dur = formatVoiceDuration(msg.voice?.duration || 0);
    return { type: 'voice', label: `Voice message (${dur})` };
  }
  if (msg.messageType === 'offer') {
    const amt = Number(msg.offer?.amount) || 0;
    const prefix = msg.offer?.isCounter ? 'Counter-offer' : 'Price offer';
    return {
      type: 'offer',
      label: amt > 0 ? `${prefix}: ₦${amt.toLocaleString()}` : msg.content || prefix,
    };
  }
  if (msg.messageType === 'meetup_proposal') {
    return {
      type: 'meetup',
      label: msg.meetup?.spotName ? `Meetup: ${msg.meetup.spotName}` : 'Safe meetup spot',
    };
  }
  if (msg.messageType === 'logistics_card') {
    return {
      type: 'logistics',
      label: msg.logisticsCard?.name
        ? `Logistics: ${msg.logisticsCard.name}`
        : 'Trusted logistics agent',
    };
  }
  return { type: msg.messageType || 'text', label: msg.content || 'New message' };
};

export const sortConversations = (list) => {
  if (!Array.isArray(list)) return [];
  return [...list].sort((a, b) => {
    const aPinned = Boolean(a?.isPinned);
    const bPinned = Boolean(b?.isPinned);
    if (aPinned !== bPinned) return aPinned ? -1 : 1;
    const ta = new Date(a?.lastMessageAt || a?.updatedAt || 0).getTime();
    const tb = new Date(b?.lastMessageAt || b?.updatedAt || 0).getTime();
    return tb - ta;
  });
};

export const canEditMessage = (msg, currentUserId) => {
  if (!msg || msg.deletedForEveryone || msg._optimisticStatus) return false;
  if (msg.messageType !== 'text') return false;
  const senderId = (msg.sender?._id || msg.sender?.id || msg.sender)?.toString();
  if (!currentUserId || senderId !== String(currentUserId)) return false;
  if (!msg.createdAt) return false;
  return Date.now() - new Date(msg.createdAt).getTime() <= EDIT_WINDOW_MS;
};

export const groupReactions = (reactions, currentUserId) => {
  if (!Array.isArray(reactions) || reactions.length === 0) return [];
  const map = new Map();
  for (const r of reactions) {
    if (!r?.emoji) continue;
    const uid = (r.user?._id || r.user)?.toString();
    if (!map.has(r.emoji)) {
      map.set(r.emoji, { emoji: r.emoji, count: 0, reactedByMe: false });
    }
    const entry = map.get(r.emoji);
    entry.count += 1;
    if (currentUserId && uid === String(currentUserId)) {
      entry.reactedByMe = true;
    }
  }
  return Array.from(map.values());
};

export const getQuickStarters = ({ isListingSeller, listingMode }) => {
  if (isListingSeller) {
    return [
      'Yes, it is still available!',
      'When would you like to inspect it?',
      'We can meet at a public spot near you.',
    ];
  }
  if (listingMode === 'service') {
    return [
      'Hi, are you available this week?',
      'What is your starting rate for this service?',
      'Where is your shop / service area?',
    ];
  }
  return [
    'Hi, is this still available?',
    'What is your last price?',
    'Can I inspect it in person today?',
  ];
};

// Build 28 crisp normalized waveform bars from live samples or deterministic seed
export const normalizeWaveformBars = (samples, seedText = '', count = 28) => {
  if (Array.isArray(samples) && samples.length >= 4) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const idx = Math.min(samples.length - 1, Math.floor((i / count) * samples.length));
      const v = Number(samples[idx]);
      out.push(Number.isFinite(v) ? Math.max(0.14, Math.min(1, v)) : 0.3);
    }
    return out;
  }

  let hash = 2166136261;
  const s = String(seedText || 'obuy-voice');
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars = [];
  for (let i = 0; i < count; i++) {
    hash ^= hash << 13;
    hash ^= hash >>> 17;
    hash ^= hash << 5;
    const raw = (Math.abs(hash) % 100) / 100;
    const envelope = Math.sin(((i + 1) / (count + 1)) * Math.PI);
    bars.push(Math.round((0.18 + raw * 0.65 * (0.45 + 0.55 * envelope)) * 100) / 100);
  }
  return bars;
};

// Partner (the other person) id for a conversation, as a string
export const getConversationPartnerId = (conv, currentUserId) => {
  if (!conv || !Array.isArray(conv.participants)) return null;
  const partner = conv.participants.find((p) => (p?._id || p?.id || p)?.toString() !== currentUserId);
  return (partner?._id || partner?.id || partner)?.toString() || null;
};

// Product info for an inbox row. Falls back to the stored snapshot when the listing was deleted.
export const getListingPreview = (conv) => {
  const listing = conv?.listing && typeof conv.listing === 'object' ? conv.listing : null;
  const snapshot = conv?.listingSnapshot || {};
  const removed = !listing || !listing._id || Boolean(conv?.listingRemoved) || Boolean(conv?.listingRemovedAt);
  const status = removed ? 'removed' : listing.status || 'active';
  const sold = !removed && (status === 'sold' || status === 'completed');
  const unavailable = !removed && status === 'inactive';
  const source = removed ? snapshot : listing;
  const image = removed ? '' : listing.images?.find?.((img) => img?.url)?.url || '';
  const hasPrice = source && source.price !== undefined && source.price !== null && source.price !== '';
  return {
    listingId: removed ? null : String(listing._id),
    title: source?.title || (removed ? 'Listing removed' : 'Listing'),
    price: hasPrice ? Number(source.price) : null,
    priceType: source?.priceType || 'fixed',
    image,
    removed,
    sold,
    unavailable,
    soldLabel: status === 'completed' ? 'Completed' : 'Sold',
    closed: removed || sold || unavailable,
    hasPendingOffer:
      !removed &&
      !sold &&
      !unavailable &&
      (Boolean(conv?.hasPendingOffer) ||
        (conv?.lastMessage?.messageType === 'offer' && conv?.lastMessage?.offer?.status === 'pending')),
  };
};
