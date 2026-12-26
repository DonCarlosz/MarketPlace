import crypto from 'crypto';
import User from '../models/User.js';
import Broadcast from '../models/Broadcast.js';
import { sendBroadcastPush } from './pushService.js';
import { sendBroadcastEmail, isBroadcastEmailConfigured } from '../utils/email.js';

export class BroadcastError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const EXACT_PUSH_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'updates-autopush.stage.mozaws.net',
  'web.push.apple.com',
  'push.opera.com',
]);
const SUFFIX_PUSH_HOSTS = ['.push.apple.com', '.notify.windows.com', '.push.samsungosp.com'];

export function validPushSubscription(sub) {
  if (!sub || typeof sub.endpoint !== 'string' || sub.endpoint.length > 2048) return false;
  if (typeof sub.keys?.p256dh !== 'string' || !sub.keys.p256dh || typeof sub.keys?.auth !== 'string' || !sub.keys.auth) return false;
  try {
    const u = new URL(sub.endpoint);
    if (u.protocol !== 'https:' || (u.port && u.port !== '443') || u.username || u.password) return false;
    const host = u.hostname.toLowerCase();
    return EXACT_PUSH_HOSTS.has(host) || SUFFIX_PUSH_HOSTS.some((s) => host.endsWith(s));
  } catch {
    return false;
  }
}

export function broadcastEmailFor(user) {
  if (!user || user.isSuspended) return '';
  const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return '';
  const verified = user.verifiedEmail != null ? user.verifiedEmail === true : user.isVerified === true;
  if (!verified) return '';
  const domain = email.split('@').pop();
  if (/(^|\.)(example\.(com|org|net)|example|test|invalid|localhost|local)$/.test(domain)) return '';
  return email;
}

export function selectBroadcastRecipients(users) {
  const pushes = [];
  const emails = [];
  const endpoints = new Set();
  const addresses = new Set();
  const pushUsers = new Set();

  for (const user of users) {
    if (user.isSuspended) continue;
    for (const sub of Array.isArray(user.pushSubscriptions) ? user.pushSubscriptions : []) {
      if (!validPushSubscription(sub) || endpoints.has(sub.endpoint)) continue;
      endpoints.add(sub.endpoint);
      pushUsers.add(String(user._id));
      pushes.push({ userId: user._id, subscription: sub });
    }
    const email = broadcastEmailFor(user);
    if (email && !addresses.has(email)) {
      addresses.add(email);
      emails.push({ userId: user._id, email, name: user.name });
    }
  }
  return {
    pushes,
    emails,
    counts: { pushUsers: pushUsers.size, pushDevices: pushes.length, emailUsers: emails.length },
  };
}

function textField(value, name, max, required = false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string') throw new BroadcastError(400, name + ' must be text.');
  const result = value.trim();
  if (required && !result) throw new BroadcastError(400, name + ' is required.');
  if (result.length > max) throw new BroadcastError(400, name + ' must be ' + max + ' characters or fewer.');
  if (result.includes('\u2014')) throw new BroadcastError(400, name + ' cannot contain an em dash. Use a comma, colon, or hyphen instead.');
  return result;
}

export function validateBroadcast(input = {}) {
  const title = textField(input.title, 'Title', 100, true);
  const body = textField(input.body, 'Message', 1000, true);
  if (/[\r\n]/.test(title)) throw new BroadcastError(400, 'Title must be a single line.');
  const channel = input.channel;
  if (!['push', 'email', 'both'].includes(channel)) throw new BroadcastError(400, 'Choose push, email, or both.');

  let url = textField(input.url, 'Link', 500);
  const buttonLabel = textField(input.buttonLabel, 'Button label', 40);
  if (url) {
    const internal = url.startsWith('/') && !url.startsWith('//') && !url.includes('\\');
    if (/[\u0000-\u0020\u007f\\]/.test(url)) throw new BroadcastError(400, 'Enter a valid link without spaces.');
    if (!internal) {
      let parsed;
      try { parsed = new URL(url); } catch { throw new BroadcastError(400, 'Enter a valid HTTPS link or an oBuy path such as /market.'); }
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
        throw new BroadcastError(400, 'Links must use HTTPS or an oBuy path such as /market.');
      }
      url = parsed.href;
    }
  } else if (buttonLabel) {
    throw new BroadcastError(400, 'Add a link or remove the button label.');
  }

  const requestId = input.requestId;
  if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(requestId)) {
    throw new BroadcastError(400, 'A valid request ID is required.');
  }
  return { title, body, url, buttonLabel, channel, requestId };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const defaults = {
  User,
  Broadcast,
  sendPush: sendBroadcastPush,
  sendEmail: sendBroadcastEmail,
  emailConfigured: isBroadcastEmailConfigured,
  sleep,
};

const USER_FIELDS = 'name email verifiedEmail isVerified isSuspended pushSubscriptions';

export function createBroadcastService(overrides = {}) {
  const d = { ...defaults, ...overrides };

  async function loadRecipients(testUserId = null) {
    const filter = { isSuspended: { $ne: true } };
    if (testUserId) filter._id = testUserId;
    const users = await d.User.find(filter).select(USER_FIELDS).lean();
    return selectBroadcastRecipients(users);
  }

  async function recoverStale() {
    // A running broadcast updates its record after every batch.
    await d.Broadcast.updateMany(
      { status: 'sending', updatedAt: { $lt: new Date(Date.now() - 15 * 60 * 1000) } },
      {
        $set: { status: 'interrupted', completedAt: new Date(), error: 'Sending stopped unexpectedly. Some recipients may have received this broadcast.' },
        $unset: { activeLock: 1 },
      }
    );
  }

  async function getOverview(adminId) {
    await recoverStale();
    const [all, own, history] = await Promise.all([
      loadRecipients(),
      loadRecipients(adminId),
      d.Broadcast.find({}).sort({ createdAt: -1 }).limit(20)
        .select('-fingerprint -activeLock -requestId -__v')
        .populate('createdBy', 'name').lean(),
    ]);
    return {
      counts: all.counts,
      testCounts: own.counts,
      emailConfigured: d.emailConfigured(),
      history,
    };
  }

  async function deliver(record, recipients) {
    const id = record._id;
    const push = { sent: 0, failed: 0, expired: 0 };
    const email = { sent: 0, failed: 0, expired: 0 };
    const save = () => d.Broadcast.updateOne({ _id: id }, { $set: { push, email } });

    try {
      if (record.channel === 'push' || record.channel === 'both') {
        for (let i = 0; i < recipients.pushes.length; i += 10) {
          const batch = recipients.pushes.slice(i, i + 10);
          await Promise.all(batch.map(async ({ userId, subscription }) => {
            try {
              await d.sendPush(subscription, {
                title: record.isTest ? '[Test] ' + record.title : record.title,
                body: record.body,
                url: record.url || '/market',
                tag: 'obuy-broadcast-' + String(id),
              });
              push.sent++;
            } catch (err) {
              push.failed++;
              if (err?.statusCode === 404 || err?.statusCode === 410) {
                push.expired++;
                try {
                  await d.User.updateOne(
                    { _id: userId },
                    { $pull: { pushSubscriptions: { endpoint: subscription.endpoint } } }
                  );
                } catch {
                  console.warn('[Broadcast] Could not remove an expired push subscription.');
                }
              }
            }
          }));
          await save();
        }
      }

      if (record.channel === 'email' || record.channel === 'both') {
        for (let i = 0; i < recipients.emails.length; i++) {
          const recipient = recipients.emails[i];
          if (i > 0) await d.sleep(600);
          try {
            await d.sendEmail({
              toEmail: recipient.email,
              toName: recipient.name,
              title: record.isTest ? '[Test] ' + record.title : record.title,
              body: record.body,
              url: record.url,
              buttonLabel: record.buttonLabel,
              idempotencyKey: 'obuy-broadcast-' + String(id) + '-' + crypto.createHash('sha256').update(recipient.email).digest('hex').slice(0, 24),
            });
            email.sent++;
          } catch {
            email.failed++;
          }
          await save();
        }
      }

      const sent = push.sent + email.sent;
      const failed = push.failed + email.failed;
      const status = failed === 0 ? 'completed' : sent > 0 ? 'completed_with_errors' : 'failed';
      await d.Broadcast.updateOne(
        { _id: id },
        { $set: { push, email, status, completedAt: new Date() }, $unset: { activeLock: 1 } }
      );
    } catch {
      console.error('[Broadcast] Sending interrupted for broadcast', String(id));
      await d.Broadcast.updateOne(
        { _id: id },
        {
          $set: { push, email, status: 'interrupted', completedAt: new Date(), error: 'Sending stopped unexpectedly. Some recipients may have received this broadcast.' },
          $unset: { activeLock: 1 },
        }
      ).catch(() => {});
    }
  }

  async function publicRecord(id) {
    return d.Broadcast.findById(id).select('-fingerprint -activeLock -requestId -__v').populate('createdBy', 'name').lean();
  }

  async function start(adminId, input, { test = false } = {}) {
    const data = validateBroadcast(input);
    if (!test && input.confirm !== true) throw new BroadcastError(400, 'Confirm the broadcast before sending to all users.');

    await d.Broadcast.init();
    await recoverStale();

    const fingerprint = crypto.createHash('sha256')
      .update(JSON.stringify([data.title, data.body, data.url, data.buttonLabel, data.channel]))
      .digest('hex');

    const existing = await d.Broadcast.findOne({ requestId: data.requestId }).lean();
    if (existing) {
      if (String(existing.createdBy) !== String(adminId) || existing.fingerprint !== fingerprint || Boolean(existing.isTest) !== test) {
        throw new BroadcastError(409, 'This request ID was already used for a different broadcast.');
      }
      return { duplicate: true, broadcast: await publicRecord(existing._id) };
    }

    const recipients = await loadRecipients(test ? adminId : null);
    const wantsPush = data.channel === 'push' || data.channel === 'both';
    const wantsEmail = data.channel === 'email' || data.channel === 'both';
    const counts = {
      pushUsers: wantsPush ? recipients.counts.pushUsers : 0,
      pushDevices: wantsPush ? recipients.counts.pushDevices : 0,
      emailUsers: wantsEmail ? recipients.counts.emailUsers : 0,
    };

    if (!counts.pushDevices && !counts.emailUsers) {
      throw new BroadcastError(400, test ? 'Your account has no eligible recipients for the selected channel.' : 'There are no eligible recipients for the selected channel.');
    }
    if (wantsEmail && counts.emailUsers && !d.emailConfigured()) {
      throw new BroadcastError(503, 'Email delivery is not configured. Nothing was sent.');
    }

    if (!test) {
      const expected = input.expectedCounts;
      if (!expected || expected.pushDevices !== counts.pushDevices || expected.emailUsers !== counts.emailUsers || expected.pushUsers !== counts.pushUsers) {
        throw new BroadcastError(409, 'Recipient counts changed. Review the updated counts and confirm again.', { counts: recipients.counts });
      }
      const duplicate = await d.Broadcast.findOne({
        isTest: false,
        fingerprint,
        createdAt: { $gte: new Date(Date.now() - 10 * 60 * 1000) },
      }).lean();
      if (duplicate) throw new BroadcastError(409, 'The same broadcast was already submitted in the last 10 minutes. Check the broadcast history.');
    }

    let record;
    try {
      record = await d.Broadcast.create({
        ...data,
        createdBy: adminId,
        fingerprint,
        isTest: test,
        recipients: counts,
        ...(test ? {} : { activeLock: 'all-users' }),
      });
    } catch (err) {
      if (err?.code === 11000) {
        const same = await d.Broadcast.findOne({ requestId: data.requestId }).lean();
        if (same && String(same.createdBy) === String(adminId) && same.fingerprint === fingerprint && Boolean(same.isTest) === test) {
          return { duplicate: true, broadcast: await publicRecord(same._id) };
        }
        throw new BroadcastError(409, 'Another broadcast is already being sent. Wait for it to finish.');
      }
      throw err;
    }

    const job = deliver(record, recipients);
    if (test || d.waitForCompletion) {
      await job;
    } else {
      job.catch(() => console.error('[Broadcast] Background delivery failed.'));
    }
    return { duplicate: false, broadcast: await publicRecord(record._id) };
  }

  return { getOverview, start };
}

export const broadcastService = createBroadcastService();
