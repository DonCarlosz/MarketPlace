import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NIGERIAN_CITIES,
  calculateDistanceKm,
  resolveCityCoordinates,
  resolveCityCoordinatesStrict,
} from '../src/utils/geo.js';
import { moderateListingText } from '../src/utils/contentModeration.js';
import {
  ROTATION_GRACE_MS,
  classifyEntry,
  pruneEntries,
} from '../src/services/refreshTokenService.js';
import {
  UNANSWERED_BUYER_AFTER_HOURS,
  isUnansweredBuyerMessage,
} from '../src/services/listingLifecycleService.js';
import { listingMatchesSavedSearch, normalizeSavedSearchInput } from '../src/services/savedSearchService.js';
import { buildListingFilters } from '../src/controllers/listingController.js';
import { parseByteRange } from '../src/routes/mediaRoutes.js';
import { isValidPushEndpoint } from '../src/routes/notificationRoutes.js';
import { isTrustedVoiceUrl } from '../src/services/mediaStorageService.js';

// 1. Geo city matching & Haversine safety
test('geo city matching uses word boundaries and avoids substring collisions', () => {
  assert.deepEqual(resolveCityCoordinatesStrict('Bauchi'), NIGERIAN_CITIES.bauchi.coordinates);
  assert.deepEqual(resolveCityCoordinatesStrict('Auchi'), NIGERIAN_CITIES.auchi.coordinates);
  assert.deepEqual(resolveCityCoordinatesStrict('Asaba'), NIGERIAN_CITIES.asaba.coordinates);
  assert.deepEqual(resolveCityCoordinatesStrict('Calabar'), NIGERIAN_CITIES.calabar.coordinates);
  assert.deepEqual(resolveCityCoordinatesStrict('Aba'), NIGERIAN_CITIES.aba.coordinates);
  assert.equal(resolveCityCoordinatesStrict('Abakaliki'), null);
  assert.deepEqual(
    resolveCityCoordinatesStrict('Victoria   Island, Lagos'),
    NIGERIAN_CITIES['victoria island'].coordinates
  );
  // Fallback function still returns Lagos for unknown towns
  assert.deepEqual(resolveCityCoordinates('Unknown Village'), NIGERIAN_CITIES.lagos.coordinates);
});

test('geo calculateDistanceKm rejects null/NaN/[0,0] and computes accurate distances', () => {
  assert.equal(calculateDistanceKm(null, 6.5, 3.3, 6.5), null);
  assert.equal(calculateDistanceKm(NaN, 6.5, 3.3, 6.5), null);
  assert.equal(calculateDistanceKm(0, 0, 3.3792, 6.5244), null);
  // Same coordinate => 0 km
  assert.equal(calculateDistanceKm(3.3792, 6.5244, 3.3792, 6.5244), 0);
  // Lagos -> Abuja is ~535 km
  const km = calculateDistanceKm(3.3792, 6.5244, 7.4951, 9.0579);
  assert.ok(km > 500 && km < 580, `Expected Lagos-Abuja ~535km, got ${km}`);
});

// 2. Content moderation hardening
test('contentModeration handles arrays and blocks cross-sentence / cross-field unless bypasses', () => {
  // Legitimate toy / safe phrases still pass
  assert.equal(moderateListingText('Nerf water gun toy', 'Great gift for kids').allowed, true);
  assert.equal(moderateListingText('iPhone 13', 'Cash on delivery, no fake alert please').allowed, true);

  // Cross-field bypass ("toy" in title cannot excuse "AK47" in description)
  const crossField = moderateListingText(
    'Kids toy',
    'Also selling AK47 rifles with live bullets'
  );
  assert.equal(crossField.allowed, false);
  assert.equal(crossField.category, 'weapons');

  // Cross-sentence bypass ("toy pistol. Selling real AK47")
  const crossSentence = moderateListingText(
    'Water gun toy. Also selling real AK47 rifle',
    'DM me'
  );
  assert.equal(crossSentence.allowed, false);
  assert.equal(crossSentence.category, 'weapons');

  // Array input (e.g. HTTP parameter pollution / array fields) should not crash and still moderate
  const arrayInput = moderateListingText(
    ['Clean title', 'Selling cocaine'],
    'Fast delivery'
  );
  assert.equal(arrayInput.allowed, false);
  assert.equal(arrayInput.category, 'drugs');
});

// 3. Refresh token rotation & reuse detection
test('refreshTokenService classifies active, grace, reused, and expired entries accurately', () => {
  const now = 1_700_000_000_000;
  const future = new Date(now + 60_000);
  const past = new Date(now - 60_000);

  assert.equal(classifyEntry(null, now), 'unknown');
  assert.equal(classifyEntry({ expiresAt: past, rotatedAt: null }, now), 'expired');
  assert.equal(classifyEntry({ expiresAt: future, rotatedAt: null }, now), 'active');
  // Within 15s multi-tab grace window
  assert.equal(
    classifyEntry({ expiresAt: future, rotatedAt: new Date(now - ROTATION_GRACE_MS + 1000) }, now),
    'grace'
  );
  // Outside grace window => reuse attack
  assert.equal(
    classifyEntry({ expiresAt: future, rotatedAt: new Date(now - ROTATION_GRACE_MS - 1000) }, now),
    'reused'
  );

  // Prune drops expired entries and caps active sessions
  const entries = Array.from({ length: 15 }, (_, i) => ({
    _id: String(i),
    createdAt: new Date(now - i * 1000),
    expiresAt: future,
    rotatedAt: null,
  }));
  entries.push({ _id: 'old', createdAt: past, expiresAt: past, rotatedAt: null });
  const kept = pruneEntries(entries, now);
  assert.equal(kept.length, 10);
  assert.ok(!kept.some((e) => e._id === 'old'));
});

// 4. Listing lifecycle unanswered-buyer rule (48h buyer-only)
test('isUnansweredBuyerMessage only triggers when last message is from buyer and >= 48h old', () => {
  const now = new Date('2026-06-10T12:00:00Z');
  const sellerId = '507f1f77bcf86cd799439011';
  const buyerId = '507f1f77bcf86cd799439022';
  const listing = {
    seller: sellerId,
    lastActivityAt: new Date(now.getTime() - 72 * 3600 * 1000),
  };

  // Buyer message 49h ago -> triggers
  assert.equal(
    isUnansweredBuyerMessage(
      {
        lastMessage: {
          sender: buyerId,
          createdAt: new Date(now.getTime() - (UNANSWERED_BUYER_AFTER_HOURS + 1) * 3600 * 1000),
        },
      },
      listing,
      now
    ),
    true
  );

  // Seller message 49h ago -> does NOT trigger
  assert.equal(
    isUnansweredBuyerMessage(
      {
        lastMessage: {
          sender: sellerId,
          createdAt: new Date(now.getTime() - (UNANSWERED_BUYER_AFTER_HOURS + 1) * 3600 * 1000),
        },
      },
      listing,
      now
    ),
    false
  );

  // Buyer message only 12h ago -> does NOT trigger
  assert.equal(
    isUnansweredBuyerMessage(
      {
        lastMessage: {
          sender: buyerId,
          createdAt: new Date(now.getTime() - 12 * 3600 * 1000),
        },
      },
      listing,
      now
    ),
    false
  );
});

// 5. Saved search single-character token matching ("iPhone 6" vs "iPhone 15")
test('savedSearchService keeps single-character tokens like "iPhone 6" so model numbers do not false-match', () => {
  const search = {
    mode: 'second-hand',
    query: 'iPhone 6',
  };
  const iphone6 = {
    status: 'active',
    mode: 'second-hand',
    title: 'Clean iPhone 6 64GB',
    description: 'Direct UK used',
    category: 'Phones & Tablets',
    price: 45000,
  };
  const iphone15 = {
    status: 'active',
    mode: 'second-hand',
    title: 'Brand New iPhone 15 Pro Max',
    description: 'Factory unlocked',
    category: 'Phones & Tablets',
    price: 1200000,
  };
  assert.equal(listingMatchesSavedSearch(iphone6, search), true);
  assert.equal(listingMatchesSavedSearch(iphone15, search), false);
});

// 6. Media byte-range RFC 9110 parser
test('parseByteRange supports standard, open-ended, and suffix ranges while rejecting malformed headers', () => {
  assert.deepEqual(parseByteRange('bytes=0-99', 1000), { start: 0, end: 99 });
  assert.deepEqual(parseByteRange('bytes=500-', 1000), { start: 500, end: 999 });
  assert.deepEqual(parseByteRange('bytes=-200', 1000), { start: 800, end: 999 });
  assert.deepEqual(parseByteRange('bytes=-5000', 1000), { start: 0, end: 999 });
  assert.deepEqual(parseByteRange('bytes=0-99999', 1000), { start: 0, end: 999 });
  assert.equal(parseByteRange('bytes=-', 1000), 'invalid');
  assert.equal(parseByteRange('bytes=-0', 1000), 'invalid');
  assert.equal(parseByteRange('bytes=1000-1200', 1000), 'invalid');
  assert.equal(parseByteRange('bytes=500-400', 1000), 'invalid');
  assert.equal(parseByteRange('items=0-10', 1000), null);
});

// 7. Web Push SSRF endpoint validation
test('isValidPushEndpoint allows trusted browser push services and blocks SSRF targets', () => {
  assert.equal(isValidPushEndpoint('https://fcm.googleapis.com/fcm/send/abc123'), true);
  assert.equal(isValidPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/xyz'), true);
  assert.equal(isValidPushEndpoint('https://web.push.apple.com/QAbc123'), true);
  assert.equal(isValidPushEndpoint('https://wns2-bn3p.notify.windows.com/?token=abc'), true);

  // Blocked targets
  assert.equal(isValidPushEndpoint('http://fcm.googleapis.com/fcm/send/abc'), false);
  assert.equal(isValidPushEndpoint('https://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isValidPushEndpoint('https://localhost:5000/internal'), false);
  assert.equal(isValidPushEndpoint('https://evil.example.com/hook'), false);
  assert.equal(isValidPushEndpoint('https://user:pass@fcm.googleapis.com/send/abc'), false);
  assert.equal(isValidPushEndpoint('https://fcm.googleapis.com:8443/send/abc'), false);
});

// 8. Voice note URL origin validation (preserves WhatsApp auto-download safely)
test('isTrustedVoiceUrl accepts oBuy media/Cloudinary voice URLs and blocks arbitrary third-party hosts', () => {
  assert.equal(isTrustedVoiceUrl('/api/media/voice-1710000000-abc.m4a'), true);
  assert.equal(isTrustedVoiceUrl('https://marketplace-5wy3.onrender.com/api/media/voice-123.webm'), true);
  assert.equal(isTrustedVoiceUrl('https://api.obuy.com.ng/api/media/voice-123.webm'), true);
  assert.equal(
    isTrustedVoiceUrl('https://res.cloudinary.com/demo/video/upload/v1710000/obuy/voice/voice-123.m4a'),
    true
  );

  // Blocked
  assert.equal(isTrustedVoiceUrl('/api/media/../../etc/passwd'), false);
  assert.equal(isTrustedVoiceUrl('/api/media/not-a-voice.jpg'), false);
  assert.equal(isTrustedVoiceUrl('https://evil.example.com/tracker.mp3'), false);
  assert.equal(
    isTrustedVoiceUrl('https://res.cloudinary.com/demo/image/upload/v1/other-folder/file.jpg'),
    false
  );
  assert.equal(isTrustedVoiceUrl('javascript:alert(1)'), false);
});

// 9. Brand-New and Service modes ignore impossible used-condition filters
test('Brand-New and Service modes ignore used condition grades in feed filters and saved searches', () => {
  const newUsed = buildListingFilters({ mode: 'new', condition: 'good' });
  assert.equal(newUsed.query.mode, 'new');
  assert.equal(newUsed.query.condition, undefined);

  const newBrandNew = buildListingFilters({ mode: 'new', condition: 'brand-new' });
  assert.equal(newBrandNew.query.condition, 'brand-new');

  const svcCond = buildListingFilters({ mode: 'service', condition: 'good' });
  assert.equal(svcCond.query.condition, undefined);

  const usedGood = buildListingFilters({ mode: 'second-hand', condition: 'good' });
  assert.equal(usedGood.query.condition, 'good');

  const savedNew = normalizeSavedSearchInput({
    query: 'iPhone',
    filters: { mode: 'new', condition: 'good' },
  });
  assert.equal(savedNew.ok, true);
  assert.equal(savedNew.value.filters.condition, '');
});
