import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreChatMessage, toSafetyFlag } from '../src/utils/chatSafety.js';

const level = (text, opts) => scoreChatMessage(text, opts)?.level || null;
const reasons = (text, opts) => scoreChatMessage(text, opts)?.reasons || [];

test('advance fee and transport money asks are high risk', () => {
  assert.equal(level('Please send transport fee first then I deliver'), 'high');
  assert.equal(level('Pay the waybill fee and I will dispatch today'), 'high');
  assert.equal(level('There is a commitment fee of 5k'), 'high');
  assert.equal(level('You must pay half first'), 'high');
  assert.ok(reasons('send me delivery money').includes('advance_payment'));
});

test('fake alert pressure is high risk', () => {
  assert.equal(level('I have sent the money, please release the item'), 'high');
  assert.equal(level('Kindly confirm the alert'), 'high');
  assert.equal(level('Check your bank app, payment has been made, release it'), 'high');
});

test('phone numbers, WhatsApp links and bank details are flagged', () => {
  assert.equal(level('Call me 08031234567'), 'caution');
  assert.equal(level('+234 803 123 4567 is my line'), 'caution');
  assert.ok(reasons('Call me 0812 345 6789').includes('phone_number'));
  assert.ok(['caution', 'high'].includes(level('wa.me/2348031234567')));
  assert.ok(reasons('join t.me/dealsng').includes('offplatform_link'));
  assert.equal(level('Pay into 0123456789 GTBank'), 'caution');
  assert.ok(reasons('Opay account 8123456789').includes('bank_details'));
});

test('new accounts carry extra weight', () => {
  const fresh = { senderCreatedAt: new Date() };
  const old = { senderCreatedAt: new Date(Date.now() - 60 * 86400000) };
  assert.equal(level('Pay into 0123456789 GTBank', fresh), 'high');
  assert.equal(level('Pay into 0123456789 GTBank', old), 'caution');
  assert.ok(reasons('Call me 08031234567', fresh).includes('new_account'));
});

test('no false positives on ordinary marketplace chat', () => {
  const clean = [
    'Hello, is this still available?',
    'Last price 250000',
    'Can you do 180k?',
    'Meet at Ugbowo by 2pm tomorrow',
    'The phone has 128GB storage and 88% battery health',
    'Order ref 1234567890',
    'No fake alert please, cash or transfer at meetup',
    'Delivery fee is 2k, pay on delivery',
    'Transport to campus is easy, I stay close',
    'I can pay half first if you like',
    'I will pay transport fee myself',
    'IMEI 356938035643809',
    'ok',
  ];
  for (const text of clean) assert.equal(scoreChatMessage(text), null, text);
});

test('the stored flag has only level, reasons and message', () => {
  const flag = toSafetyFlag(scoreChatMessage('send transport money first'));
  assert.deepEqual(Object.keys(flag).sort(), ['level', 'message', 'reasons']);
  assert.match(flag.message, /never pay transport fees/);
  assert.equal(toSafetyFlag(null), null);
});
