import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildListingPreview,
  renderPreviewHtml,
  buildSitemapXml,
  toOgImageUrl,
  escapeHtml,
  safeJsonLd,
  CRAWLER_UA_RE,
} from '../src/routes/seoRoutes.js';

const listing = {
  _id: '6b1f24411674f6815015b02a',
  title: 'Dell Latitude 3190 <x360>',
  description: 'Touchscreen, 8GB RAM, 128GB SSD.   Clean and fast.',
  price: 170000,
  priceType: 'negotiable',
  mode: 'second-hand',
  category: 'Electronics',
  condition: 'good',
  status: 'active',
  images: [{ url: 'https://res.cloudinary.com/demo/image/upload/v1/obuy/listings/a.webp' }],
  location: { city: 'Lagos', neighborhood: 'Yaba' },
  seller: { name: 'Ada' },
};

test('listing preview has price-rich title, JPEG Cloudinary image and Product JSON-LD', () => {
  const p = buildListingPreview(listing);
  assert.equal(p.title, 'Dell Latitude 3190 <x360> - ₦170,000 in Lagos | oBuy');
  assert.match(p.image, /\/image\/upload\/w_1200,h_630,c_fill,g_auto,q_auto,f_jpg\/v1\//);
  assert.equal(p.jsonLd['@type'], 'Product');
  assert.equal(p.jsonLd.offers.priceCurrency, 'NGN');
  assert.equal(p.jsonLd.offers.price, '170000');
  assert.equal(p.jsonLd.offers.itemCondition, 'https://schema.org/UsedCondition');
  assert.match(p.description, /^Used, good condition · Yaba, Lagos\. Touchscreen/);

  const html = renderPreviewHtml({ ...p, redirect: false });
  assert.ok(html.includes('&lt;x360&gt;'));
  assert.ok(!html.includes('<x360>'));
  assert.ok(html.includes('<meta name="twitter:card" content="summary_large_image">'));
  assert.ok(!html.includes('http-equiv="refresh"'));
  assert.ok(!html.includes('\u2014'));
});

test('service listings use Service schema and no item condition', () => {
  const p = buildListingPreview({ ...listing, mode: 'service', condition: 'not-applicable', priceType: 'starting-at', serviceType: 'Home cleaning' });
  assert.equal(p.jsonLd['@type'], 'Service');
  assert.equal(p.jsonLd.offers.itemCondition, undefined);
  assert.match(p.title, /From ₦170,000 in Lagos/);
});

test('humans get an instant redirect with nonce script', () => {
  const html = renderPreviewHtml({ ...buildListingPreview(listing), redirect: true, nonce: 'abc' });
  assert.ok(html.includes('<meta http-equiv="refresh" content="0;url=https://obuy.vercel.app/listing/6b1f24411674f6815015b02a">'));
  assert.ok(html.includes('<script nonce="abc">window.location.replace("https://obuy.vercel.app/listing/6b1f24411674f6815015b02a");</script>'));
});

test('media URLs become crawler-safe JPEG renditions', () => {
  assert.equal(
    toOgImageUrl('/api/media/listing-1795433557751-49a324c1c46ff84d.webp'),
    'https://marketplace-5wy3.onrender.com/og/image/listing-1795433557751-49a324c1c46ff84d.jpg'
  );
  assert.equal(toOgImageUrl('javascript:alert(1)'), null);
  assert.equal(toOgImageUrl(''), null);
});

test('escaping helpers neutralise markup', () => {
  assert.equal(escapeHtml('"><script>'), '&quot;&gt;&lt;script&gt;');
  assert.ok(!safeJsonLd({ a: '</script><b>' }).includes('</script>'));
});

test('crawler user agents are detected, browsers are not', () => {
  for (const ua of ['WhatsApp/2.23.20.0', 'Twitterbot/1.0', 'facebookexternalhit/1.1', 'TelegramBot (like TwitterBot)', 'Mozilla/5.0 (compatible; Googlebot/2.1)']) {
    assert.ok(CRAWLER_UA_RE.test(ua), ua);
  }
  assert.ok(!CRAWLER_UA_RE.test('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'));
});

test('sitemap is valid XML with listing and seller URLs', () => {
  const xml = buildSitemapXml({
    listings: [{ _id: 'l1', updatedAt: new Date('2026-12-01T00:00:00Z') }],
    sellers: [{ _id: 's1', lastListedAt: new Date('2026-12-02T00:00:00Z') }],
  });
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(xml.includes('<loc>https://obuy.vercel.app/listing/l1</loc>'));
  assert.ok(xml.includes('<loc>https://obuy.vercel.app/usr/s1</loc>'));
  assert.ok(xml.includes('<lastmod>2026-12-01T00:00:00.000Z</lastmod>'));
});
