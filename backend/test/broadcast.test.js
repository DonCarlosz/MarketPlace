import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {
  createBroadcastService, selectBroadcastRecipients, validateBroadcast,
} from '../src/services/broadcastService.js';
import { renderBroadcastEmail } from '../src/utils/broadcastEmailTemplate.js';
import { sendBroadcastEmail } from '../src/utils/email.js';
import { generateAccessToken } from '../src/utils/token.js';
import User from '../src/models/User.js';

const sub = (n) => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/' + n, keys: { p256dh: 'key', auth: 'auth' } });
const users = () => [
  { _id: 'admin', name: 'Admin', email: 'admin@example.net', verifiedEmail: true, pushSubscriptions: [sub(1)] },
  { _id: 'owner', name: 'Owner', email: 'owner@mail.test-obuy.com', verifiedEmail: true, pushSubscriptions: [sub(2)] },
  { _id: 'buyer', name: 'Buyer', email: 'BUYER@shop-obuy.com', isVerified: true, pushSubscriptions: [sub(2), sub(3)] },
  { _id: 'unverified', name: 'New', email: 'new@shop-obuy.com', verifiedEmail: false, isVerified: false },
  { _id: 'suspended', name: 'Suspended', email: 'bad@shop-obuy.com', verifiedEmail: true, isSuspended: true, pushSubscriptions: [sub(4)] },
];

const input = (extra = {}) => ({
  title: 'Hello oBuy', body: 'A new update.', channel: 'both',
  url: '/market', buttonLabel: 'Browse', requestId: 'request-0001',
  confirm: true, expectedCounts: { pushUsers: 3, pushDevices: 3, emailUsers: 2 },
  ...extra,
});

function query(value) {
  const q = {
    select: () => q, sort: () => q, limit: () => q, populate: () => q,
    lean: async () => structuredClone(value),
    then: (resolve, reject) => Promise.resolve(structuredClone(value)).then(resolve, reject),
  };
  return q;
}

function fixture() {
  const dbUsers = users();
  const records = [];
  const sentPush = [];
  const sentEmail = [];
  const removed = [];

  const matches = (r, f) => Object.entries(f).every(([k, v]) => {
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if (v.$gte) return r[k] >= v.$gte;
      if (v.$lt) return r[k] < v.$lt;
    }
    return r[k] === v;
  });

  const Broadcast = {
    init: async () => {},
    find: () => query(records),
    findOne: (f) => query(records.find((r) => matches(r, f)) || null),
    findById: (id) => query(records.find((r) => r._id === id) || null),
    create: async (data) => {
      if (records.some((r) => r.requestId === data.requestId || (data.activeLock && r.activeLock === data.activeLock))) {
        const e = new Error('duplicate'); e.code = 11000; throw e;
      }
      const r = { ...structuredClone(data), _id: 'b' + (records.length + 1), status: 'sending', createdAt: new Date(), updatedAt: new Date() };
      records.push(r);
      return r;
    },
    updateOne: async (f, update) => {
      const r = records.find((x) => matches(x, f));
      if (r) {
        Object.assign(r, structuredClone(update.$set || {}));
        for (const k of Object.keys(update.$unset || {})) delete r[k];
      }
    },
    updateMany: async () => {},
  };
  const MockUser = {
    find: (f) => query(dbUsers.filter((u) => !u.isSuspended && (!f._id || u._id === f._id))),
    updateOne: async (f, update) => { removed.push({ id: f._id, endpoint: update.$pull.pushSubscriptions.endpoint }); },
  };
  const service = createBroadcastService({
    User: MockUser, Broadcast,
    waitForCompletion: true,
    sleep: async () => {},
    emailConfigured: () => true,
    sendPush: async (s, p) => {
      if (s.endpoint.endsWith('/3')) { const e = new Error('gone'); e.statusCode = 410; throw e; }
      sentPush.push({ endpoint: s.endpoint, payload: p });
    },
    sendEmail: async (m) => { sentEmail.push(m); },
  });
  return { service, records, sentPush, sentEmail, removed };
}

test('selects eligible recipients and removes duplicate devices and addresses', () => {
  const r = selectBroadcastRecipients(users());
  assert.deepEqual(r.counts, { pushUsers: 3, pushDevices: 3, emailUsers: 2 });
  assert.deepEqual(r.emails.map((e) => e.email), ['owner@mail.test-obuy.com', 'buyer@shop-obuy.com']);
});

test('validates content and links', () => {
  assert.throws(() => validateBroadcast(input({ title: '' })), /Title is required/);
  assert.throws(() => validateBroadcast(input({ title: 'a\nb' })), /single line/);
  assert.throws(() => validateBroadcast(input({ channel: 'sms' })), /Choose/);
  assert.throws(() => validateBroadcast(input({ url: 'javascript:alert(1)' })), /HTTPS/);
  assert.throws(() => validateBroadcast(input({ url: '//evil.example' })), /valid HTTPS/);
  assert.equal(validateBroadcast(input({ url: 'https://obuy.com.ng/market' })).url, 'https://obuy.com.ng/market');
});

test('sends to all eligible recipients, records results, removes expired subscriptions, and blocks duplicates', async () => {
  const f = fixture();
  await assert.rejects(() => f.service.start('admin', input({ confirm: false })), /Confirm/);
  await assert.rejects(() => f.service.start('admin', input({ expectedCounts: { pushUsers: 0, pushDevices: 0, emailUsers: 0 } })), /counts changed/);

  const result = await f.service.start('admin', input());
  assert.equal(result.broadcast.status, 'completed_with_errors');
  assert.deepEqual(result.broadcast.push, { sent: 2, failed: 1, expired: 1 });
  assert.deepEqual(result.broadcast.email, { sent: 2, failed: 0, expired: 0 });
  assert.equal(f.removed.length, 1);
  assert.equal(f.records[0].activeLock, undefined);

  const again = await f.service.start('admin', input());
  assert.equal(again.duplicate, true);
  await assert.rejects(() => f.service.start('admin', input({ requestId: 'request-0002' })), /same broadcast/);
  assert.equal(f.sentPush.length, 2);
  assert.equal(f.sentEmail.length, 2);
});

test('test send reaches only the requesting admin', async () => {
  const f = fixture();
  const result = await f.service.start('owner', input({ requestId: 'test-request-1', userId: 'buyer' }), { test: true });
  assert.equal(result.broadcast.isTest, true);
  assert.deepEqual(f.sentPush.map((p) => p.endpoint), [sub(2).endpoint]);
  assert.deepEqual(f.sentEmail.map((e) => e.toEmail), ['owner@mail.test-obuy.com']);
  assert.equal(f.sentEmail[0].title, '[Test] Hello oBuy');
});

test('email template is a single card with escaped content and dark mode styles', () => {
  const { html, text } = renderBroadcastEmail({ title: '<Hello>', body: 'One\nTwo <script>', url: '/market', buttonLabel: 'Open' });
  assert.equal((html.match(/class="obuy-card"/g) || []).length, 1);
  assert.match(html, /&lt;Hello&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /prefers-color-scheme:dark/);
  assert.match(html, /https:\/\/obuy.com.ng\/market/);
  assert.match(text, /Open: https:\/\/obuy.com.ng\/market/);
});

test('broadcast email sends individually and falls back to Brevo', async () => {
  const saved = { fetch: globalThis.fetch, r: process.env.RESEND_API_KEY, b: process.env.BREVO_API_KEY };
  const calls = [];
  try {
    process.env.RESEND_API_KEY = 'test-resend';
    process.env.BREVO_API_KEY = 'test-brevo';
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ id: '1', messageId: '2' }), { status: calls.length === 1 ? 500 : 201 });
    };
    const result = await sendBroadcastEmail({ toEmail: 'buyer@shop-obuy.com', title: 'Hello', body: 'Update' });
    assert.equal(result.provider, 'brevo');
    assert.deepEqual(calls[0].body.to, ['buyer@shop-obuy.com']);
    assert.equal(calls[1].body.to.length, 1);
    assert.equal(calls[1].body.to[0].email, 'buyer@shop-obuy.com');
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.r === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = saved.r;
    if (saved.b === undefined) delete process.env.BREVO_API_KEY; else process.env.BREVO_API_KEY = saved.b;
  }
});

test('admin broadcast routes reject anonymous, regular, and moderator users', async () => {
  const { default: adminRoutes } = await import('../src/routes/adminRoutes.js');
  const original = User.findById;
  let role = 'user';
  User.findById = () => ({ select: async () => ({ _id: '507f1f77bcf86cd799439011', role, tokenVersion: 0 }) });
  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRoutes);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/admin/broadcasts';
  try {
    assert.equal((await fetch(base)).status, 401);
    const token = generateAccessToken('507f1f77bcf86cd799439011', 0);
    for (role of ['user', 'moderator']) {
      for (const [method, suffix] of [['GET', ''], ['POST', ''], ['POST', '/test']]) {
        const res = await fetch(base + suffix, { method, headers: { Authorization: 'Bearer ' + token } });
        assert.equal(res.status, 403);
      }
    }
  } finally {
    User.findById = original;
    await new Promise((resolve) => server.close(resolve));
  }
});

test('email starts with a hidden preheader containing only the message body', () => {
  const { html, text } = renderBroadcastEmail({
    title: 'Announcement title',
    body: 'First line <safe>\nSecond line & more',
    url: '/market',
    buttonLabel: 'Visit oBuy',
  });
  const match = html.match(/<body[^>]*><div class="obuy-preheader" style="([^"]*)">([\s\S]*?)<\/div><table/);
  assert.ok(match);
  assert.match(match[1], /display:none/);
  assert.match(match[1], /mso-hide:all/);
  assert.equal(match[2], 'First line &lt;safe&gt; Second line &amp; more' + '&#847;&zwnj;&nbsp;'.repeat(150));
  assert.doesNotMatch(match[2], /Announcement title|oBuy|Visit oBuy/);
  assert.equal(text, 'Announcement title\n\nFirst line <safe>\nSecond line & more\n\nVisit oBuy: https://obuy.com.ng/market');
});
