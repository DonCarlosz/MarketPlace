// G16: safe meetup proposals (accept / decline, arrival check-in, follow-up timing).
// Pure helpers live here so they are unit tested without a database.

export const MEETUP_STATUSES = ['proposed', 'accepted', 'declined'];
export const MAX_SCHEDULE_AHEAD_DAYS = 60;
// After this long past the scheduled time (or an arrival) the buyer gets "Did it go well?"
export const FOLLOW_UP_AFTER_MS = 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v) => {
  if (v === null || v === undefined || typeof v === 'boolean' || Array.isArray(v)) return undefined;
  if (typeof v === 'string' && !v.trim()) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

const ALLOWED_MAP_HOSTS = new Set([
  'maps.google.com',
  'www.google.com',
  'google.com',
  'maps.app.goo.gl',
  'goo.gl',
  'maps.apple.com',
  'www.openstreetmap.org',
  'openstreetmap.org',
  'osm.org',
]);

const sanitizeMapUrl = (raw) => {
  const candidate = str(raw, 500);
  if (!candidate) return '';
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:') return '';
    if (!ALLOWED_MAP_HOSTS.has(parsed.hostname.toLowerCase())) return '';
    return parsed.toString();
  } catch {
    return '';
  }
};

// Legacy proposals (before G16) have no status and behave as "proposed"
export const meetupStatusOf = (meetup) =>
  MEETUP_STATUSES.includes(meetup?.status) ? meetup.status : 'proposed';

export const parseScheduledFor = (value, now = new Date()) => {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  // Allow a small past window (clock skew, "now") and at most 60 days ahead
  if (d.getTime() < now.getTime() - 6 * 60 * 60 * 1000) return null;
  if (d.getTime() > now.getTime() + MAX_SCHEDULE_AHEAD_DAYS * DAY_MS) return null;
  return d;
};

// Whitelist the client payload so a proposal can never smuggle status or arrivals
export const sanitizeMeetupInput = (meetup = {}, now = new Date()) => {
  const lat = num(meetup.lat);
  const lng = num(meetup.lng);
  return {
    spotName: str(meetup.spotName, 120),
    spotType: str(meetup.spotType, 60),
    address: str(meetup.address, 200),
    spaceTag: str(meetup.spaceTag, 80),
    plainDescription: str(meetup.plainDescription, 300),
    mapUrl: sanitizeMapUrl(meetup.mapUrl),
    distance: str(meetup.distance, 40),
    ...(lat !== undefined && Math.abs(lat) <= 90 ? { lat } : {}),
    ...(lng !== undefined && Math.abs(lng) <= 180 ? { lng } : {}),
    notes: str(meetup.notes, 300),
    status: 'proposed',
    scheduledFor: parseScheduledFor(meetup.scheduledFor, now),
    arrivals: [],
  };
};

// Only the person who received the proposal can accept or decline it, and only once
export const canRespondToMeetup = (message, userId) => {
  if (!message || message.messageType !== 'meetup_proposal') return { ok: false, code: 'not_found' };
  if (String(message.sender?._id || message.sender) === String(userId)) return { ok: false, code: 'own_proposal' };
  if (meetupStatusOf(message.meetup) !== 'proposed') return { ok: false, code: 'already_answered' };
  return { ok: true };
};

// Either participant can check in once on an accepted meetup
export const canCheckIn = (message, userId) => {
  if (!message || message.messageType !== 'meetup_proposal') return { ok: false, code: 'not_found' };
  if (meetupStatusOf(message.meetup) !== 'accepted') return { ok: false, code: 'not_accepted' };
  const already = (message.meetup?.arrivals || []).some((a) => String(a.user?._id || a.user) === String(userId));
  if (already) return { ok: false, code: 'already_arrived' };
  return { ok: true };
};

export const buildArrivalText = (name, meetup) => {
  const who = str(name, 60) || 'Your contact';
  const where = str(meetup?.spotName, 120) || 'the meetup spot';
  return `${who} has arrived at ${where}`;
};

// The buyer sees "Did your meetup go well?" once someone has arrived, or an hour after the
// scheduled time passed, on an accepted meetup.
export const isFollowUpDue = (meetup, now = new Date()) => {
  if (meetupStatusOf(meetup) !== 'accepted') return false;
  const arrivals = Array.isArray(meetup?.arrivals) ? meetup.arrivals : [];
  if (arrivals.length > 0) return true;
  if (meetup?.scheduledFor) {
    return now.getTime() - new Date(meetup.scheduledFor).getTime() >= FOLLOW_UP_AFTER_MS;
  }
  return false;
};
