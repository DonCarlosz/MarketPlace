// WhatsApp-style persistent chat retention, scoped per user.
//
// The conversation list and recent messages per conversation are kept in localStorage so that
// the chat page can read them SYNCHRONOUSLY on its very first render (IndexedDB hydration is
// async and would still leave the first frame empty). Every read and write is wrapped in
// try/catch, so private mode, disabled storage, or a full quota can never throw.

const PREFIX = 'obuy_chat_v2:';
const INDEX_KEY = 'obuy_chat_v2:users';
const VERSION = 2;

const MAX_CONVERSATIONS = 150;
const MAX_THREADS = 40;
const MAX_MESSAGES_PER_THREAD = 250;
const MAX_USERS_ON_DISK = 2;
const MAX_RECORD_CHARS = 1_000_000;

// In-memory mirror, so reads stay fast and still work if localStorage writes fail.
const memory = new Map();

function storage() {
  try {
    if (typeof localStorage === 'undefined' || !localStorage) return null;
    return localStorage;
  } catch {
    return null;
  }
}

function safeGet(key) {
  try {
    const s = storage();
    return s ? s.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSet(key, value) {
  try {
    const s = storage();
    if (!s) return false;
    s.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeRemove(key) {
  try {
    const s = storage();
    if (s) s.removeItem(key);
  } catch {
    // ignore
  }
}

const idOf = (value) => {
  if (!value) return '';
  if (typeof value === 'object') return String(value._id || value.id || '');
  return String(value);
};

const userKey = (userId) => String(userId || '');

function emptyRecord(userId) {
  return { v: VERSION, userId, savedAt: Date.now(), inbox: null, threads: {} };
}

function normalizeRecord(raw, userId) {
  if (!raw || typeof raw !== 'object' || raw.v !== VERSION) return null;
  const threads = raw.threads && typeof raw.threads === 'object' && !Array.isArray(raw.threads) ? raw.threads : {};
  return {
    v: VERSION,
    userId,
    savedAt: Number(raw.savedAt) || Date.now(),
    inbox: raw.inbox && typeof raw.inbox === 'object' ? raw.inbox : null,
    threads,
  };
}

function readUsersIndex() {
  try {
    const parsed = JSON.parse(safeGet(INDEX_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((u) => typeof u === 'string') : [];
  } catch {
    return [];
  }
}

function touchUsersIndex(userId) {
  const list = readUsersIndex().filter((u) => u !== userId);
  list.push(userId);
  while (list.length > MAX_USERS_ON_DISK) {
    const evicted = list.shift();
    if (evicted && evicted !== userId) {
      safeRemove(PREFIX + evicted);
      memory.delete(evicted);
    }
  }
  safeSet(INDEX_KEY, JSON.stringify(list));
}

function loadRecord(userId) {
  const uid = userKey(userId);
  if (!uid) return null;
  if (memory.has(uid)) return memory.get(uid);
  let record = null;
  try {
    const raw = safeGet(PREFIX + uid);
    if (raw) record = normalizeRecord(JSON.parse(raw), uid);
  } catch {
    record = null;
  }
  if (!record) record = emptyRecord(uid);
  memory.set(uid, record);
  return record;
}

function persist(userId) {
  const uid = userKey(userId);
  const record = memory.get(uid);
  if (!uid || !record) return;
  record.savedAt = Date.now();
  let payload = null;
  try {
    payload = JSON.stringify(record);
  } catch {
    return;
  }
  if (safeSet(PREFIX + uid, payload)) {
    touchUsersIndex(uid);
    return;
  }
  // Quota exceeded or storage unavailable: retry progressively smaller snapshots on a clone
  // so live in-memory threads are never wiped when localStorage is full.
  try {
    const totalThreads = Object.keys(record.threads).length;
    const targets = [Math.max(4, Math.floor(totalThreads / 2)), 4, 1].filter(
      (n, idx, arr) => n < totalThreads && arr.indexOf(n) === idx
    );
    if (targets.length === 0 && totalThreads > 0) targets.push(0);
    for (const keep of targets) {
      const candidate = { ...record, threads: { ...record.threads } };
      shrinkThreads(candidate, keep);
      if (safeSet(PREFIX + uid, JSON.stringify(candidate))) {
        touchUsersIndex(uid);
        return;
      }
    }
  } catch {
    // Keep the in-memory copy only
  }
}

function sortedThreadIds(record) {
  return Object.keys(record.threads).sort(
    (a, b) => (record.threads[b]?.updatedAt || 0) - (record.threads[a]?.updatedAt || 0),
  );
}

function shrinkThreads(record, keep) {
  const ids = sortedThreadIds(record);
  ids.slice(Math.max(0, keep)).forEach((id) => {
    delete record.threads[id];
  });
}

function evictThreads(record) {
  const ids = sortedThreadIds(record);
  if (ids.length <= MAX_THREADS) {
    // Still too large? Drop the biggest old threads if the serialized record is huge.
    return;
  }
  ids.slice(MAX_THREADS).forEach((id) => {
    delete record.threads[id];
  });
}

function isPersistableMessage(m) {
  if (!m || typeof m !== 'object' || m._optimisticStatus) return false;
  const v = m.voice;
  const url = v && typeof v.url === 'string' ? v.url : '';
  if (url.startsWith('blob:')) return false;
  return Boolean(m._id);
}

function capMessages(list) {
  const clean = (Array.isArray(list) ? list : []).filter(isPersistableMessage);
  return clean.length > MAX_MESSAGES_PER_THREAD ? clean.slice(clean.length - MAX_MESSAGES_PER_THREAD) : clean;
}

function capConversations(list) {
  const clean = Array.isArray(list) ? list.filter((c) => c && c._id) : [];
  return clean.slice(0, MAX_CONVERSATIONS);
}

/** Synchronous read of the cached inbox for one user. Returns null when nothing is cached. */
export function getCachedInbox(userId) {
  try {
    const record = loadRecord(userId);
    if (!record || !record.inbox || !Array.isArray(record.inbox.conversations)) return null;
    return {
      conversations: record.inbox.conversations,
      blockedUsers: Array.isArray(record.inbox.blockedUsers) ? record.inbox.blockedUsers : [],
      lastActiveConvId: record.inbox.lastActiveConvId || null,
    };
  } catch {
    return null;
  }
}

/** Persist the conversation list (and blocked users / last open chat) for one user. */
export function saveInboxSnapshot(userId, snapshot) {
  try {
    const uid = userKey(userId);
    if (!uid || !snapshot || !Array.isArray(snapshot.conversations)) return false;
    const record = loadRecord(uid);
    const prev = record.inbox || {};
    record.inbox = {
      conversations: capConversations(snapshot.conversations),
      blockedUsers: Array.isArray(snapshot.blockedUsers) ? snapshot.blockedUsers : prev.blockedUsers || [],
      lastActiveConvId:
        snapshot.lastActiveConvId !== undefined ? snapshot.lastActiveConvId || null : prev.lastActiveConvId || null,
      updatedAt: Date.now(),
    };
    evictThreads(record);
    persist(uid);
    return true;
  } catch {
    return false;
  }
}

/** Synchronous read of cached messages for one user's conversation. Returns null when not cached. */
export function getCachedMessages(userId, conversationId) {
  try {
    const record = loadRecord(userId);
    const cid = String(conversationId || '');
    if (!record || !cid) return null;
    const thread = record.threads[cid];
    if (!thread || !Array.isArray(thread.messages)) return null;
    return thread.messages;
  } catch {
    return null;
  }
}

/** Returns true when this conversation has a cached thread (even an empty one). */
export function hasCachedMessages(userId, conversationId) {
  return Array.isArray(getCachedMessages(userId, conversationId));
}

/** Persist recent messages for one conversation. Optimistic/unsent placeholders are dropped. */
export function saveThreadMessages(userId, conversationId, messages) {
  try {
    const uid = userKey(userId);
    const cid = String(conversationId || '');
    if (!uid || !cid || !Array.isArray(messages)) return false;
    const record = loadRecord(uid);
    record.threads[cid] = { messages: capMessages(messages), updatedAt: Date.now() };
    evictThreads(record);
    try {
      const size = JSON.stringify(record).length;
      if (size > MAX_RECORD_CHARS) shrinkThreads(record, Math.max(4, MAX_THREADS / 2));
    } catch {
      // ignore
    }
    persist(uid);
    return true;
  } catch {
    return false;
  }
}

export function removeThread(userId, conversationId) {
  try {
    const uid = userKey(userId);
    const cid = String(conversationId || '');
    if (!uid || !cid) return;
    const record = loadRecord(uid);
    if (record.threads[cid]) {
      delete record.threads[cid];
      persist(uid);
    }
    if (record.inbox && Array.isArray(record.inbox.conversations)) {
      record.inbox.conversations = record.inbox.conversations.filter((c) => String(c._id) !== cid);
      if (record.inbox.lastActiveConvId && String(record.inbox.lastActiveConvId) === cid) {
        record.inbox.lastActiveConvId = null;
      }
    }
    persist(uid);
  } catch {
    // ignore
  }
}

/** Drop every conversation id whose messages belong to threads the user deleted. */
export function removeConversationsFromInbox(userId, conversationIds) {
  try {
    const uid = userKey(userId);
    if (!uid) return;
    const record = loadRecord(uid);
    const drop = new Set((conversationIds || []).map((id) => String(id)));
    if (record.inbox && Array.isArray(record.inbox.conversations)) {
      record.inbox.conversations = record.inbox.conversations.filter((c) => !drop.has(String(c._id)));
    }
    drop.forEach((cid) => {
      delete record.threads[cid];
    });
    persist(uid);
  } catch {
    // ignore
  }
}

/** Clear one user's cached chats (or every user's chats when no id is given). Never throws. */
export function clearChatCache(userId) {
  try {
    if (userId) {
      const uid = userKey(userId);
      memory.delete(uid);
      safeRemove(PREFIX + uid);
      const list = readUsersIndex().filter((u) => u !== uid);
      safeSet(INDEX_KEY, JSON.stringify(list));
      return;
    }
    const users = new Set([...readUsersIndex(), ...memory.keys()]);
    users.forEach((u) => {
      memory.delete(u);
      safeRemove(PREFIX + u);
    });
    safeRemove(INDEX_KEY);
  } catch {
    memory.clear();
  }
}

// ---------------------------------------------------------------------------
// Merge helpers
// ---------------------------------------------------------------------------

const timeOf = (m) => {
  const t = Date.parse(m?.createdAt || '');
  return Number.isFinite(t) ? t : 0;
};

function sortMessages(list) {
  return list
    .map((m, idx) => ({ m, idx }))
    .sort((a, b) => timeOf(a.m) - timeOf(b.m) || a.idx - b.idx)
    .map((x) => x.m);
}

/**
 * Merge a fresh server message list into the messages currently shown.
 * - Server copy is authoritative for persisted messages (edits, deletes, receipts, reactions).
 * - Optimistic/pending messages whose clientTempId is not yet on the server are preserved and
 *   placed at the end, so a background refresh never makes a just-sent message disappear.
 * - Deduplicated by _id and clientTempId, ordered by createdAt.
 */
export function mergeServerMessages(current, serverMessages, keepIds) {
  const currentList = Array.isArray(current) ? current : [];
  const serverList = Array.isArray(serverMessages) ? serverMessages : [];

  const byId = new Map();
  const order = [];
  const seenTemp = new Set();
  serverList.forEach((m) => {
    if (!m) return;
    const id = idOf(m._id);
    if (id && byId.has(id)) return;
    if (id) byId.set(id, m);
    order.push(m);
    if (m.clientTempId) seenTemp.add(String(m.clientTempId));
  });

  const serverIds = new Set(order.map((m) => idOf(m._id)).filter(Boolean));
  const serverTemps = new Set(order.map((m) => (m.clientTempId ? String(m.clientTempId) : '')).filter(Boolean));
  const kept = [];
  const arrived = [];
  currentList.forEach((m) => {
    if (!m) return;
    const id = idOf(m._id);
    const temp = m.clientTempId ? String(m.clientTempId) : '';
    const pending = Boolean(m._optimisticStatus);
    if (pending) {
      if (id && serverIds.has(id)) return;
      if (temp && (serverIds.has(temp) || serverTemps.has(temp))) return;
      if (id && seenTemp.has(id)) return;
      kept.push(m);
      return;
    }
    // A persisted message that arrived over the socket while this fetch was in flight
    // must not disappear just because the response was snapshotted before it landed.
    if (keepIds && id && keepIds.has(id) && !serverIds.has(id)) {
      arrived.push(m);
    }
  });

  return [...sortMessages(order), ...sortMessages(arrived), ...kept];
}

/** Insert or replace a live message in a list (reconciles optimistic by clientTempId). */
export function upsertLiveMessage(list, incoming) {
  const base = Array.isArray(list) ? list : [];
  if (!incoming) return base;
  const id = idOf(incoming._id);
  const temp = incoming.clientTempId ? String(incoming.clientTempId) : '';
  let inserted = false;
  const next = [];
  for (const m of base) {
    const mid = idOf(m._id);
    const mtemp = m.clientTempId ? String(m.clientTempId) : '';
    const matches = (id && mid === id) || (temp && (mid === temp || mtemp === temp));
    if (matches) {
      if (!inserted) {
        next.push(incoming);
        inserted = true;
      }
      continue;
    }
    next.push(m);
  }
  if (!inserted) next.push(incoming);
  return next;
}

/** Apply a partial update (edit, delete, reaction, receipt) to one message in a list. */
export function patchMessage(list, updated) {
  const base = Array.isArray(list) ? list : [];
  if (!updated || !updated._id) return base;
  const id = idOf(updated._id);
  let found = false;
  const next = base.map((m) => {
    if (idOf(m._id) === id) {
      found = true;
      return { ...m, ...updated };
    }
    return m;
  });
  return found ? next : base;
}

export function conversationIdOfMessage(msg) {
  return idOf(msg?.conversation?._id || msg?.conversation || msg?.conversationId || '');
}

/** Apply one incoming live message to a user's cached thread (works even when the chat page is closed). */
export function applyLiveMessageToCache(userId, msg) {
  try {
    const cid = conversationIdOfMessage(msg);
    if (!userId || !cid || !msg?._id) return false;
    const existing = getCachedMessages(userId, cid);
    // Do not create a partial thread from one live message if the full history was never cached.
    if (!Array.isArray(existing)) return false;
    const existingIds = new Set(existing.map((m) => idOf(m._id)));
    const incomingId = idOf(msg._id);
    const next = existingIds.has(incomingId)
      ? existing.map((m) => (idOf(m._id) === incomingId ? { ...m, ...msg } : m))
      : upsertLiveMessage(existing, msg);
    saveThreadMessages(userId, cid, next);
    return true;
  } catch {
    return false;
  }
}

export function applyMessagePatchToCache(userId, conversationId, updated) {
  try {
    const cid = String(conversationId || conversationIdOfMessage(updated) || '');
    if (!userId || !cid || !updated?._id) return false;
    const existing = getCachedMessages(userId, cid);
    if (!Array.isArray(existing)) return false;
    saveThreadMessages(userId, cid, patchMessage(existing, updated));
    return true;
  } catch {
    return false;
  }
}

/**
 * Insert a brand-new conversation into the cached inbox (or move/update an existing one)
 * when a live message arrives for it. Returns the updated conversation list.
 */
export function upsertConversationInInbox(userId, conversation, message) {
  try {
    const uid = userKey(userId);
    if (!uid || !conversation || !conversation._id) return null;
    const record = loadRecord(uid);
    const inbox = record.inbox || { conversations: [], blockedUsers: [], lastActiveConvId: null };
    const list = Array.isArray(inbox.conversations) ? inbox.conversations.slice() : [];
    const cid = String(conversation._id);
    const idx = list.findIndex((c) => String(c._id) === cid);
    const merged = { ...(idx >= 0 ? list[idx] : {}), ...conversation };
    if (message) {
      merged.lastMessage = message;
      merged.lastMessageAt = message.createdAt || new Date().toISOString();
    }
    if (idx >= 0) list[idx] = merged;
    else list.unshift(merged);
    record.inbox = { ...inbox, conversations: capConversations(list) };
    if (cid && message) {
      const existing = record.threads[cid]?.messages || [];
      record.threads[cid] = { messages: capMessages(upsertLiveMessage(existing, message)), updatedAt: Date.now() };
      evictThreads(record);
    }
    persist(uid);
    return record.inbox.conversations;
  } catch {
    return null;
  }
}

/** Test hook: drop the in-memory mirror so the next read comes from localStorage. */
export function __resetChatCacheMemoryForTests() {
  memory.clear();
}
