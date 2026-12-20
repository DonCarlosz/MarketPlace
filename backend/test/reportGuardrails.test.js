import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
  buildCreateReport,
  MAX_REPORTS_PER_24H,
  REPORT_WINDOW_MS,
  DISMISSED_COOLDOWN_MS,
} from '../src/controllers/reportController.js';

const oid = () => new mongoose.Types.ObjectId().toString();

const makeRes = () => {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
};

const chainable = (value) => ({
  select() {
    return this;
  },
  lean: async () => value,
});

const createHarness = ({
  users = [],
  listings = [],
  conversations = [],
  reports = [],
  nowMs = Date.parse('2026-12-20T12:00:00Z'),
} = {}) => {
  let currentNow = nowMs;
  const userSet = new Set(users.map(String));
  const listingMap = new Map(listings.map((l) => [String(l._id), l]));
  const convoList = conversations.map((c) => ({
    ...c,
    participants: c.participants.map(String),
  }));
  const reportList = reports.map((r) => ({
    _id: r._id || oid(),
    reporter: String(r.reporter),
    targetType: r.targetType,
    targetId: String(r.targetId),
    reason: r.reason || 'spam',
    details: r.details || '',
    status: r.status || 'pending',
    createdAt: r.createdAt || new Date(currentNow),
    updatedAt: r.updatedAt || r.createdAt || new Date(currentNow),
    resolvedAt: r.resolvedAt !== undefined ? r.resolvedAt : null,
  }));

  const matchesOrClause = (doc, clause) => {
    for (const [key, cond] of Object.entries(clause)) {
      const val = doc[key];
      if (cond === null) {
        if (val !== null) return false;
      } else if (cond && typeof cond === 'object' && '$gte' in cond) {
        if (!val || new Date(val).getTime() < new Date(cond.$gte).getTime()) return false;
      } else if (cond && typeof cond === 'object' && '$exists' in cond) {
        const exists = val !== undefined;
        if (exists !== cond.$exists) return false;
      } else if (val !== cond) {
        return false;
      }
    }
    return true;
  };

  const ReportModel = {
    findOne(query) {
      const match = reportList.find((r) => {
        if (query.reporter && String(r.reporter) !== String(query.reporter)) return false;
        if (query.targetType && r.targetType !== query.targetType) return false;
        if (query.targetId && String(r.targetId) !== String(query.targetId)) return false;
        if (query.status) {
          if (typeof query.status === 'string' && r.status !== query.status) return false;
          if (query.status.$in && !query.status.$in.includes(r.status)) return false;
        }
        if (Array.isArray(query.$or)) {
          if (!query.$or.some((clause) => matchesOrClause(r, clause))) return false;
        }
        return true;
      });
      return chainable(match || null);
    },
    async countDocuments(query) {
      return reportList.filter((r) => {
        if (query.reporter && String(r.reporter) !== String(query.reporter)) return false;
        if (query.createdAt?.$gte) {
          if (new Date(r.createdAt).getTime() < new Date(query.createdAt.$gte).getTime()) {
            return false;
          }
        }
        return true;
      }).length;
    },
    async create(payload) {
      const doc = {
        _id: oid(),
        reporter: String(payload.reporter),
        targetType: payload.targetType,
        targetId: String(payload.targetId),
        reason: payload.reason,
        details: payload.details || '',
        status: 'pending',
        createdAt: new Date(currentNow),
        updatedAt: new Date(currentNow),
        resolvedAt: null,
      };
      reportList.push(doc);
      return doc;
    },
  };

  const ListingModel = {
    findById(id) {
      return chainable(listingMap.get(String(id)) || null);
    },
  };

  const UserModel = {
    async exists(query) {
      return userSet.has(String(query._id)) ? { _id: String(query._id) } : null;
    },
  };

  const ConversationModel = {
    async exists(query) {
      const required = (query.participants?.$all || []).map(String);
      const found = convoList.find((c) => required.every((id) => c.participants.includes(id)));
      return found ? { _id: found._id || oid() } : null;
    },
  };

  const handler = buildCreateReport({
    ReportModel,
    ListingModel,
    UserModel,
    ConversationModel,
    now: () => currentNow,
  });

  const submit = async (reporterId, body) => {
    const req = { user: { _id: reporterId }, body };
    const res = makeRes();
    let nextErr = null;
    await handler(req, res, (err) => {
      nextErr = err;
    });
    assert.equal(nextErr, null, `Unexpected error passed to next: ${nextErr?.message}`);
    return res;
  };

  return {
    submit,
    reportList,
    advanceMs(ms) {
      currentNow += ms;
    },
  };
};

test('blocks self-reporting own account and own listing', async () => {
  const sellerId = oid();
  const ownListingId = oid();
  const h = createHarness({
    users: [sellerId],
    listings: [{ _id: ownListingId, seller: sellerId }],
  });

  const selfUser = await h.submit(sellerId, {
    targetType: 'user',
    targetId: sellerId,
    reason: 'harassment',
  });
  assert.equal(selfUser.statusCode, 400);
  assert.match(selfUser.body.message, /cannot report your own account/i);

  const selfListing = await h.submit(sellerId, {
    targetType: 'listing',
    targetId: ownListingId,
    reason: 'spam',
  });
  assert.equal(selfListing.statusCode, 400);
  assert.match(selfListing.body.message, /cannot report your own listing/i);
  assert.equal(h.reportList.length, 0);
});

test('requires an existing conversation to report a user, but allows listing reports without chat', async () => {
  const buyerId = oid();
  const sellerId = oid();
  const seller2Id = oid();
  const listingId = oid();

  const h = createHarness({
    users: [buyerId, sellerId, seller2Id],
    listings: [{ _id: listingId, seller: sellerId }],
    conversations: [
      { participants: [buyerId, seller2Id], status: 'pending' },
    ],
  });

  // Random user with no chat cannot report seller
  const blockedUserReport = await h.submit(buyerId, {
    targetType: 'user',
    targetId: sellerId,
    reason: 'fraud-scam',
  });
  assert.equal(blockedUserReport.statusCode, 403);
  assert.match(blockedUserReport.body.message, /after starting a conversation/i);

  // Listing report succeeds without any conversation
  const listingReport = await h.submit(buyerId, {
    targetType: 'listing',
    targetId: listingId,
    reason: 'prohibited-item',
    details: '  Suspicious listing  ',
  });
  assert.equal(listingReport.statusCode, 201);
  assert.equal(listingReport.body.report.details, 'Suspicious listing');

  // User report succeeds when a conversation exists (even pending)
  const allowedUserReport = await h.submit(buyerId, {
    targetType: 'user',
    targetId: seller2Id,
    reason: 'harassment',
  });
  assert.equal(allowedUserReport.statusCode, 201);
});

test('blocks duplicate reports while existing report is pending or investigating', async () => {
  const buyerId = oid();
  const sellerId = oid();
  const listing1 = oid();
  const listing2 = oid();

  const h = createHarness({
    users: [buyerId, sellerId],
    listings: [
      { _id: listing1, seller: sellerId },
      { _id: listing2, seller: sellerId },
    ],
    reports: [
      { reporter: buyerId, targetType: 'listing', targetId: listing1, status: 'pending' },
      { reporter: buyerId, targetType: 'listing', targetId: listing2, status: 'investigating' },
    ],
  });

  const dupPending = await h.submit(buyerId, {
    targetType: 'listing',
    targetId: listing1,
    reason: 'spam',
  });
  assert.equal(dupPending.statusCode, 409);

  const dupInvestigating = await h.submit(buyerId, {
    targetType: 'listing',
    targetId: listing2,
    reason: 'fraud-scam',
  });
  assert.equal(dupInvestigating.statusCode, 409);
});

test('enforces 24h cooldown after a dismissed report on the same target', async () => {
  const buyerId = oid();
  const sellerId = oid();
  const listingId = oid();
  const nowMs = Date.parse('2026-12-20T12:00:00Z');

  const h = createHarness({
    nowMs,
    users: [buyerId, sellerId],
    listings: [{ _id: listingId, seller: sellerId }],
    reports: [
      {
        reporter: buyerId,
        targetType: 'listing',
        targetId: listingId,
        status: 'dismissed',
        createdAt: new Date(nowMs - 48 * 60 * 60 * 1000),
        resolvedAt: new Date(nowMs - 2 * 60 * 60 * 1000),
      },
    ],
  });

  const withinCooldown = await h.submit(buyerId, {
    targetType: 'listing',
    targetId: listingId,
    reason: 'spam',
  });
  assert.equal(withinCooldown.statusCode, 429);
  assert.match(withinCooldown.body.message, /recently dismissed/i);

  // Move forward past 24h since dismissal
  h.advanceMs(DISMISSED_COOLDOWN_MS);
  const afterCooldown = await h.submit(buyerId, {
    targetType: 'listing',
    targetId: listingId,
    reason: 'spam',
  });
  assert.equal(afterCooldown.statusCode, 201);
});

test('enforces max 2 reports per user per 24 hours without affecting other users', async () => {
  const buyer1 = oid();
  const buyer2 = oid();
  const sellerId = oid();
  const listing1 = oid();
  const listing2 = oid();
  const listing3 = oid();

  assert.equal(MAX_REPORTS_PER_24H, 2);

  const h = createHarness({
    users: [buyer1, buyer2, sellerId],
    listings: [
      { _id: listing1, seller: sellerId },
      { _id: listing2, seller: sellerId },
      { _id: listing3, seller: sellerId },
    ],
  });

  const r1 = await h.submit(buyer1, { targetType: 'listing', targetId: listing1, reason: 'spam' });
  const r2 = await h.submit(buyer1, { targetType: 'listing', targetId: listing2, reason: 'spam' });
  const r3 = await h.submit(buyer1, { targetType: 'listing', targetId: listing3, reason: 'spam' });

  assert.equal(r1.statusCode, 201);
  assert.equal(r2.statusCode, 201);
  assert.equal(r3.statusCode, 429);
  assert.match(r3.body.message, /daily limit of 2 reports/i);

  // Another user can still report
  const otherUserRes = await h.submit(buyer2, {
    targetType: 'listing',
    targetId: listing3,
    reason: 'fraud-scam',
  });
  assert.equal(otherUserRes.statusCode, 201);

  // After 24 hours, buyer1 can report again
  h.advanceMs(REPORT_WINDOW_MS + 1000);
  const afterWindow = await h.submit(buyer1, {
    targetType: 'listing',
    targetId: listing3,
    reason: 'fraud-scam',
  });
  assert.equal(afterWindow.statusCode, 201);
});

test('rejects invalid payloads and missing targets cleanly', async () => {
  const buyerId = oid();
  const h = createHarness({ users: [buyerId] });

  const badType = await h.submit(buyerId, {
    targetType: 'comment',
    targetId: oid(),
    reason: 'spam',
  });
  assert.equal(badType.statusCode, 400);

  const badId = await h.submit(buyerId, {
    targetType: 'listing',
    targetId: 'not-an-object-id',
    reason: 'spam',
  });
  assert.equal(badId.statusCode, 400);

  const missingListing = await h.submit(buyerId, {
    targetType: 'listing',
    targetId: oid(),
    reason: 'spam',
  });
  assert.equal(missingListing.statusCode, 404);

  const missingUser = await h.submit(buyerId, {
    targetType: 'user',
    targetId: oid(),
    reason: 'harassment',
  });
  assert.equal(missingUser.statusCode, 404);
});
