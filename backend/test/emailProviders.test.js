import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { sendOtpEmail } from '../src/utils/email.js';

const ENV_KEYS = ['RESEND_API_KEY', 'RESEND_FROM_EMAIL', 'RESEND_REPLY_TO', 'BREVO_API_KEY', 'BREVO_SENDER_EMAIL', 'BREVO_SENDER_NAME'];
const realFetch = globalThis.fetch;
const savedEnv = {};
let calls;

const jsonRes = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const mockFetch = (handler) => {
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init);
  };
};

beforeEach(() => {
  calls = [];
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  globalThis.fetch = async () => {
    throw new Error('Unexpected live network call in test');
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

const args = { toEmail: 'user@example.com', toName: 'Ada', otp: '123456', purpose: 'signup' };

test('uses Resend as primary when RESEND_API_KEY is set', async () => {
  process.env.RESEND_API_KEY = 'test-resend-key';
  process.env.BREVO_API_KEY = 'test-brevo-key';
  mockFetch(() => jsonRes(200, { id: 'resend-id-1' }));

  const result = await sendOtpEmail(args);

  assert.deepEqual(result, { success: true, messageId: 'resend-id-1' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer test-resend-key');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.from, 'oBuy <noreply@obuy.com.ng>');
  assert.deepEqual(body.to, ['user@example.com']);
  assert.match(body.subject, /123456/);
});

test('honours RESEND_FROM_EMAIL override', async () => {
  process.env.RESEND_API_KEY = 'test-resend-key';
  process.env.RESEND_FROM_EMAIL = 'oBuy <hello@obuy.com.ng>';
  mockFetch(() => jsonRes(200, { id: 'x' }));

  await sendOtpEmail(args);

  assert.equal(JSON.parse(calls[0].init.body).from, 'oBuy <hello@obuy.com.ng>');
});

test('falls back to Brevo when Resend returns a non-OK response (e.g. 429)', async () => {
  process.env.RESEND_API_KEY = 'test-resend-key';
  process.env.BREVO_API_KEY = 'test-brevo-key';
  mockFetch((url) =>
    url.includes('resend.com')
      ? jsonRes(429, { message: 'Daily limit reached' })
      : jsonRes(201, { messageId: 'brevo-id-1' })
  );

  const result = await sendOtpEmail(args);

  assert.deepEqual(result, { success: true, messageId: 'brevo-id-1' });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[1].url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(calls[1].init.headers['api-key'], 'test-brevo-key');
});

test('falls back to Brevo when Resend throws a network error', async () => {
  process.env.RESEND_API_KEY = 'test-resend-key';
  process.env.BREVO_API_KEY = 'test-brevo-key';
  mockFetch((url) => {
    if (url.includes('resend.com')) throw new Error('network down');
    return jsonRes(201, { messageId: 'brevo-id-2' });
  });

  const result = await sendOtpEmail(args);

  assert.equal(result.messageId, 'brevo-id-2');
  assert.equal(calls.length, 2);
});

test('uses Brevo directly when RESEND_API_KEY is not set', async () => {
  process.env.BREVO_API_KEY = 'test-brevo-key';
  mockFetch(() => jsonRes(201, { messageId: 'brevo-id-3' }));

  const result = await sendOtpEmail(args);

  assert.equal(result.messageId, 'brevo-id-3');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.brevo.com/v3/smtp/email');
});

test('throws the Resend error when Resend fails and Brevo is not configured', async () => {
  process.env.RESEND_API_KEY = 'test-resend-key';
  mockFetch(() => jsonRes(500, { message: 'boom' }));

  await assert.rejects(() => sendOtpEmail(args), /boom/);
  assert.equal(calls.length, 1);
});

test('throws when no email provider is configured', async () => {
  await assert.rejects(() => sendOtpEmail(args), /not configured/);
  assert.equal(calls.length, 0);
});

test('throws when both providers fail', async () => {
  process.env.RESEND_API_KEY = 'test-resend-key';
  process.env.BREVO_API_KEY = 'test-brevo-key';
  mockFetch((url) =>
    url.includes('resend.com') ? jsonRes(500, { message: 'resend down' }) : jsonRes(500, { message: 'brevo down' })
  );

  await assert.rejects(() => sendOtpEmail(args), /brevo down/);
  assert.equal(calls.length, 2);
});
