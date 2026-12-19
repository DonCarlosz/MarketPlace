import express from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import sharp from 'sharp';
import Listing from '../models/Listing.js';
import User from '../models/User.js';
import Media from '../models/Media.js';

/**
 * Crawler-facing SEO & link preview routes.
 *
 * Vercel rewrites requests from link-preview bots and search crawlers for
 * /listing/:id and /usr/:userId to /og/listing/:id and /og/user/:userId here, so
 * WhatsApp, X, Telegram, Facebook, iMessage and Google get real titles, photos and
 * Product JSON-LD instead of the empty SPA shell. Humans who land on these URLs
 * directly are redirected straight to the app.
 */

const router = express.Router();

export const SITE_URL = String(process.env.PUBLIC_SITE_URL || 'https://obuy.vercel.app').replace(/\/+$/, '');
const API_PUBLIC_URL = String(
  process.env.PUBLIC_API_URL ||
    (process.env.RENDER_EXTERNAL_HOSTNAME ? `https://${process.env.RENDER_EXTERNAL_HOSTNAME}` : 'https://marketplace-5wy3.onrender.com')
).replace(/\/+$/, '');
const DEFAULT_OG_IMAGE = `${SITE_URL}/og-default.png`;
const SITE_NAME = 'oBuy';
const DEFAULT_DESCRIPTION =
  'Buy and sell second-hand and brand-new items, and book trusted local services across Nigeria. Meet in public and inspect before you pay.';

export const CRAWLER_UA_RE =
  /(whatsapp|twitterbot|facebookexternalhit|facebot|meta-externalagent|telegrambot|discordbot|slackbot|linkedinbot|googlebot|google-inspectiontool|adsbot-google|bingbot|applebot|pinterest|redditbot|embedly|skypeuripreview|snapchat|duckduckbot|yandex|iframely|vkshare|viber|line-poker|bot\b|crawler|spider|preview)/i;

const isObjectId = (v) => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v) && /^[a-f0-9]{24}$/i.test(v);

export const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const escapeXml = escapeHtml;

/** JSON for <script type="application/ld+json">, safe against </script> breakouts. */
export const safeJsonLd = (obj) =>
  JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

const collapse = (text) => String(text || '').replace(/\s+/g, ' ').trim();

export const truncateText = (text, max = 160) => {
  const clean = collapse(text);
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 3);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.;:!-]+$/, '')}...`;
};

export const formatNaira = (price, priceType = 'fixed') => {
  const n = Number(price) || 0;
  if (n === 0 || priceType === 'free') return 'Free';
  const base = `₦${n.toLocaleString('en-NG')}`;
  if (priceType === 'hourly') return `${base}/hr`;
  if (priceType === 'starting-at') return `From ${base}`;
  return base;
};

const CONDITION_LABELS = {
  'brand-new': 'Brand new',
  'like-new': 'Like new',
  good: 'Used, good condition',
  fair: 'Used, fair condition',
  'for-parts': 'For parts or repair',
};

const SCHEMA_CONDITION = {
  'brand-new': 'https://schema.org/NewCondition',
  'like-new': 'https://schema.org/UsedCondition',
  good: 'https://schema.org/UsedCondition',
  fair: 'https://schema.org/UsedCondition',
  'for-parts': 'https://schema.org/DamagedCondition',
};

const locationLabel = (loc) => {
  const city = collapse(loc?.city);
  const hood = collapse(loc?.neighborhood);
  if (hood && city && hood.toLowerCase() !== city.toLowerCase()) return `${hood}, ${city}`;
  return city || hood || 'Nigeria';
};

/** Absolute, crawler-friendly 1200x630 JPEG URL for a stored listing / avatar image. */
export const toOgImageUrl = (rawUrl) => {
  const url = String(rawUrl || '').trim();
  if (!url) return null;

  const mediaMatch = url.match(/^(?:https?:\/\/[^/]+)?\/api\/media\/([a-zA-Z0-9._-]+)$/);
  if (mediaMatch) {
    const base = mediaMatch[1].replace(/\.[a-z0-9]+$/i, '');
    return `${API_PUBLIC_URL}/og/image/${encodeURIComponent(base)}.jpg`;
  }

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.hostname === 'res.cloudinary.com' && parsed.pathname.includes('/image/upload/')) {
      // JPEG output keeps WhatsApp / iMessage happy (some crawlers skip WebP & AVIF)
      parsed.pathname = parsed.pathname.replace(
        '/image/upload/',
        '/image/upload/w_1200,h_630,c_fill,g_auto,q_auto,f_jpg/'
      );
      return parsed.toString();
    }
    if (parsed.hostname === 'images.unsplash.com') {
      parsed.searchParams.set('w', '1200');
      parsed.searchParams.set('h', '630');
      parsed.searchParams.set('fit', 'crop');
      parsed.searchParams.set('fm', 'jpg');
      parsed.searchParams.set('q', '80');
      return parsed.toString();
    }
    return parsed.toString();
  } catch {
    return null;
  }
};

const shouldRedirectHuman = (req) => !CRAWLER_UA_RE.test(String(req.get('user-agent') || ''));

/** Shared HTML document for previews. */
export const renderPreviewHtml = ({
  title,
  description,
  canonicalUrl,
  image,
  imageAlt,
  ogType = 'website',
  jsonLd = null,
  extraMeta = '',
  bodyHtml = '',
  redirect = false,
  nonce = '',
  status = 200,
}) => {
  const img = image || DEFAULT_OG_IMAGE;
  const isDefaultImage = img === DEFAULT_OG_IMAGE;
  const redirectTags = redirect
    ? `<meta http-equiv="refresh" content="0;url=${escapeHtml(canonicalUrl)}">
    <script nonce="${escapeHtml(nonce)}">window.location.replace(${safeJsonLd(canonicalUrl)});</script>`
    : '';

  return `<!doctype html>
<html lang="en-NG">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(title)}</title>
    <meta name="description" content="${escapeHtml(description)}">
    <link rel="canonical" href="${escapeHtml(canonicalUrl)}">
    ${status === 404 ? '<meta name="robots" content="noindex">' : '<meta name="robots" content="index, follow, max-image-preview:large">'}
    <meta property="og:site_name" content="${SITE_NAME}">
    <meta property="og:locale" content="en_NG">
    <meta property="og:type" content="${escapeHtml(ogType)}">
    <meta property="og:title" content="${escapeHtml(title)}">
    <meta property="og:description" content="${escapeHtml(description)}">
    <meta property="og:url" content="${escapeHtml(canonicalUrl)}">
    <meta property="og:image" content="${escapeHtml(img)}">
    <meta property="og:image:secure_url" content="${escapeHtml(img)}">
    <meta property="og:image:type" content="${isDefaultImage ? 'image/png' : 'image/jpeg'}">
    <meta property="og:image:width" content="1200">
    <meta property="og:image:height" content="630">
    <meta property="og:image:alt" content="${escapeHtml(imageAlt || title)}">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${escapeHtml(title)}">
    <meta name="twitter:description" content="${escapeHtml(description)}">
    <meta name="twitter:image" content="${escapeHtml(img)}">
    <meta name="twitter:image:alt" content="${escapeHtml(imageAlt || title)}">
    ${extraMeta}
    <link rel="icon" href="${SITE_URL}/favicon.svg" type="image/svg+xml">
    ${jsonLd ? `<script type="application/ld+json">${safeJsonLd(jsonLd)}</script>` : ''}
    ${redirectTags}
    <style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:640px;margin:40px auto;padding:0 20px;color:#0f172a;line-height:1.5}img{max-width:100%;border-radius:16px}a{color:#ea580c}</style>
  </head>
  <body>
    ${bodyHtml}
    <p><a href="${escapeHtml(canonicalUrl)}">Open on oBuy</a></p>
  </body>
</html>`;
};

const sendPreview = (req, res, opts) => {
  const nonce = crypto.randomBytes(12).toString('base64');
  const redirect = shouldRedirectHuman(req);
  const html = renderPreviewHtml({ ...opts, redirect, nonce });
  res.status(opts.status || 200);
  res.set({
    'Content-Type': 'text/html; charset=utf-8',
    // Short browser/crawler cache only; never let a shared CDN reuse crawler HTML for humans
    'Cache-Control': 'public, max-age=300',
    Vary: 'User-Agent',
    'Content-Security-Policy': `default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  });
  res.send(html);
};

const notFoundPreview = (req, res, canonicalUrl) =>
  sendPreview(req, res, {
    status: 404,
    title: `${SITE_NAME}: Second-Hand, New Items & Local Services`,
    description: DEFAULT_DESCRIPTION,
    canonicalUrl,
    image: DEFAULT_OG_IMAGE,
    bodyHtml: `<h1>This listing is no longer available</h1><p>${escapeHtml(DEFAULT_DESCRIPTION)}</p>`,
  });

/* ------------------------------ Listing preview ----------------------------- */

export const buildListingPreview = (listing) => {
  const canonicalUrl = `${SITE_URL}/listing/${listing._id}`;
  const isService = listing.mode === 'service';
  const isActive = listing.status === 'active';
  const priceLabel = formatNaira(listing.price, listing.priceType);
  const place = locationLabel(listing.location);
  const city = collapse(listing.location?.city) || place;
  const cleanTitle = truncateText(listing.title, 90);

  const isCompletedService = isService && listing.status === 'completed';
  const inactivePrefix = isActive ? '' : isCompletedService ? '[Completed] ' : '[Sold] ';
  const title = `${inactivePrefix}${cleanTitle} - ${priceLabel} in ${city} | oBuy`;

  const facts = [];
  if (isService) {
    facts.push(collapse(listing.serviceType) || collapse(listing.category) || 'Local service');
  } else if (CONDITION_LABELS[listing.condition]) {
    facts.push(CONDITION_LABELS[listing.condition]);
  }
  facts.push(place);
  if (listing.allowsDelivery) facts.push('Delivery available');
  const description = truncateText(`${facts.join(' · ')}. ${collapse(listing.description)}`, 200);

  const firstImage = (listing.images || []).find((img) => img?.url)?.url;
  const image = toOgImageUrl(firstImage) || DEFAULT_OG_IMAGE;
  const allImages = (listing.images || [])
    .map((img) => toOgImageUrl(img?.url))
    .filter(Boolean)
    .slice(0, 6);

  const offer = {
    '@type': 'Offer',
    url: canonicalUrl,
    priceCurrency: 'NGN',
    price: String(Number(listing.price) || 0),
    availability: isActive ? 'https://schema.org/InStock' : 'https://schema.org/SoldOut',
    areaServed: { '@type': 'City', name: city },
    ...(listing.seller?.name ? { seller: { '@type': 'Person', name: collapse(listing.seller.name) } } : {}),
  };
  if (!isService && SCHEMA_CONDITION[listing.condition]) {
    offer.itemCondition = SCHEMA_CONDITION[listing.condition];
  }

  const jsonLd = isService
    ? {
        '@context': 'https://schema.org',
        '@type': 'Service',
        name: collapse(listing.title),
        description: truncateText(listing.description, 500),
        url: canonicalUrl,
        ...(allImages.length ? { image: allImages } : {}),
        category: collapse(listing.category),
        serviceType: collapse(listing.serviceType) || collapse(listing.category),
        areaServed: { '@type': 'City', name: city },
        ...(listing.seller?.name ? { provider: { '@type': 'Person', name: collapse(listing.seller.name) } } : {}),
        offers: offer,
      }
    : {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: collapse(listing.title),
        description: truncateText(listing.description, 500),
        url: canonicalUrl,
        sku: String(listing._id),
        ...(allImages.length ? { image: allImages } : {}),
        category: collapse(listing.category),
        offers: offer,
      };

  const extraMeta = [
    `<meta property="product:price:amount" content="${escapeHtml(String(Number(listing.price) || 0))}">`,
    '<meta property="product:price:currency" content="NGN">',
    `<meta property="product:availability" content="${isActive ? 'in stock' : 'out of stock'}">`,
    !isService && listing.condition === 'brand-new' ? '<meta property="product:condition" content="new">' : '',
    !isService && listing.condition && listing.condition !== 'brand-new' && listing.condition !== 'not-applicable'
      ? '<meta property="product:condition" content="used">'
      : '',
    '<meta name="twitter:label1" content="Price">',
    `<meta name="twitter:data1" content="${escapeHtml(priceLabel)}">`,
    '<meta name="twitter:label2" content="Location">',
    `<meta name="twitter:data2" content="${escapeHtml(place)}">`,
  ]
    .filter(Boolean)
    .join('\n    ');

  const bodyHtml = `<article>
      ${firstImage ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(cleanTitle)}" width="600" height="315">` : ''}
      <h1>${escapeHtml(collapse(listing.title))}</h1>
      <p><strong>${escapeHtml(priceLabel)}</strong> · ${escapeHtml(place)}${isActive ? '' : isCompletedService ? ' · Completed' : ' · Sold'}</p>
      <p>${escapeHtml(truncateText(listing.description, 600))}</p>
      <p>Meet in a busy public place and inspect before you pay.</p>
    </article>`;

  return {
    title,
    description,
    canonicalUrl,
    image,
    imageAlt: cleanTitle,
    ogType: isService ? 'website' : 'product',
    jsonLd,
    extraMeta,
    bodyHtml,
  };
};

router.get('/og/listing/:id', async (req, res, next) => {
  const id = String(req.params.id || '');
  const canonicalUrl = `${SITE_URL}/listing/${encodeURIComponent(id)}`;
  try {
    if (!isObjectId(id)) return notFoundPreview(req, res, canonicalUrl);
    const listing = await Listing.findById(id)
      .select('title description price priceType mode category condition serviceType images location status allowsDelivery seller')
      .populate('seller', 'name')
      .lean();
    if (!listing || listing.status === 'inactive') return notFoundPreview(req, res, canonicalUrl);
    return sendPreview(req, res, buildListingPreview(listing));
  } catch (err) {
    return next(err);
  }
});

/* ------------------------------ Seller preview ------------------------------ */

router.get('/og/user/:userId', async (req, res, next) => {
  const userId = String(req.params.userId || '');
  const canonicalUrl = `${SITE_URL}/usr/${encodeURIComponent(userId)}`;
  try {
    if (!isObjectId(userId)) return notFoundPreview(req, res, canonicalUrl);
    const [seller, activeCount, topListing] = await Promise.all([
      User.findById(userId).select('name avatar bio location createdAt').lean(),
      Listing.countDocuments({ seller: userId, status: 'active' }),
      Listing.findOne({ seller: userId, status: 'active', 'images.0': { $exists: true } })
        .sort({ views: -1, createdAt: -1 })
        .select('images title')
        .lean(),
    ]);
    if (!seller) return notFoundPreview(req, res, canonicalUrl);

    const name = truncateText(seller.name || 'oBuy seller', 60);
    const city = collapse(seller.location?.city);
    const title = `${name}'s Shop on oBuy`;
    const countLabel = activeCount === 1 ? '1 active listing' : `${activeCount} active listings`;
    const description = truncateText(
      `${countLabel}${city ? ` in ${city}` : ''}. ${collapse(seller.bio) || 'Browse their items and services, chat in the app, then meet in public and inspect before you pay.'}`,
      200
    );
    const image =
      toOgImageUrl(topListing?.images?.[0]?.url) || toOgImageUrl(seller.avatar) || DEFAULT_OG_IMAGE;

    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'ProfilePage',
      url: canonicalUrl,
      name: title,
      mainEntity: {
        '@type': 'Person',
        name: collapse(seller.name),
        ...(seller.avatar && toOgImageUrl(seller.avatar) ? { image: toOgImageUrl(seller.avatar) } : {}),
        ...(city ? { homeLocation: { '@type': 'City', name: city } } : {}),
      },
    };

    return sendPreview(req, res, {
      title,
      description,
      canonicalUrl,
      image,
      imageAlt: title,
      ogType: 'profile',
      jsonLd,
      bodyHtml: `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p>`,
    });
  } catch (err) {
    return next(err);
  }
});

/* ------------------------ Crawler-safe JPEG renditions ---------------------- */

const OG_IMAGE_CACHE_MAX = 40;
const ogImageCache = new Map();

export function evictOgImageCache(filename) {
  if (!filename || typeof filename !== 'string') return;
  const base = filename.replace(/\.[a-z0-9]+$/i, '');
  ogImageCache.delete(filename);
  ogImageCache.delete(base);
}

router.get('/og/image/:name.jpg', async (req, res, next) => {
  try {
    const base = String(req.params.name || '');
    if (!/^[a-zA-Z0-9._-]{1,160}$/.test(base) || base.includes('..')) return res.status(400).end();

    let jpeg = ogImageCache.get(base);
    if (!jpeg) {
      const doc = await Media.findOne({
        filename: { $in: [`${base}.webp`, `${base}.jpg`, `${base}.jpeg`, `${base}.png`, base] },
        contentType: /^image\//,
      })
        .select('data')
        .lean();
      if (!doc?.data) return res.status(404).end();
      const buf = Buffer.isBuffer(doc.data) ? doc.data : Buffer.from(doc.data.buffer || doc.data);
      jpeg = await sharp(buf, { failOn: 'none' })
        .rotate()
        .resize(1200, 630, { fit: 'cover', position: 'attention' })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 78, mozjpeg: true })
        .toBuffer();
      ogImageCache.set(base, jpeg);
      while (ogImageCache.size > OG_IMAGE_CACHE_MAX) ogImageCache.delete(ogImageCache.keys().next().value);
    }

    res.set({
      'Content-Type': 'image/jpeg',
      'Content-Length': jpeg.length,
      'Cache-Control': 'public, max-age=604800, immutable',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    return res.send(jpeg);
  } catch (err) {
    return next(err);
  }
});

/* --------------------------------- Sitemap ---------------------------------- */

const SITEMAP_TTL_MS = 10 * 60 * 1000;
const MAX_SITEMAP_LISTINGS = 5000;
const MAX_SITEMAP_SELLERS = 1000;
let sitemapCache = { xml: null, builtAt: 0 };
let sitemapBuildPromise = null;

export const buildSitemapXml = ({ listings = [], sellers = [], now = new Date() }) => {
  const iso = (d) => {
    const t = d ? new Date(d) : now;
    return Number.isNaN(t.getTime()) ? now.toISOString() : t.toISOString();
  };
  const urls = [
    { loc: `${SITE_URL}/`, changefreq: 'daily', priority: '1.0', lastmod: iso(listings[0]?.updatedAt) },
    { loc: `${SITE_URL}/market`, changefreq: 'hourly', priority: '0.9', lastmod: iso(listings[0]?.updatedAt) },
    ...listings.map((l) => ({
      loc: `${SITE_URL}/listing/${l._id}`,
      lastmod: iso(l.updatedAt || l.createdAt),
      changefreq: 'weekly',
      priority: '0.8',
    })),
    ...sellers.map((s) => ({
      loc: `${SITE_URL}/usr/${s._id}`,
      lastmod: iso(s.lastListedAt),
      changefreq: 'weekly',
      priority: '0.5',
    })),
  ];

  const body = urls
    .map(
      (u) =>
        `  <url>\n    <loc>${escapeXml(u.loc)}</loc>\n    <lastmod>${u.lastmod}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
};

async function getOrBuildSitemapXml() {
  if (sitemapCache.xml && Date.now() - sitemapCache.builtAt <= SITEMAP_TTL_MS) {
    return sitemapCache.xml;
  }
  if (!sitemapBuildPromise) {
    sitemapBuildPromise = (async () => {
      const [listings, sellers] = await Promise.all([
        Listing.find({ status: 'active' })
          .sort({ createdAt: -1 })
          .limit(MAX_SITEMAP_LISTINGS)
          .select('_id updatedAt createdAt')
          .lean(),
        Listing.aggregate([
          { $match: { status: 'active' } },
          { $group: { _id: '$seller', lastListedAt: { $max: '$updatedAt' } } },
          { $sort: { lastListedAt: -1 } },
          { $limit: MAX_SITEMAP_SELLERS },
        ]),
      ]);
      const xml = buildSitemapXml({ listings, sellers });
      sitemapCache = { xml, builtAt: Date.now() };
      return xml;
    })().finally(() => {
      sitemapBuildPromise = null;
    });
  }
  return sitemapBuildPromise;
}

router.get('/sitemap.xml', async (req, res, next) => {
  try {
    const xml = await getOrBuildSitemapXml();
    res.set({
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=600, s-maxage=600',
    });
    return res.send(xml);
  } catch (err) {
    return next(err);
  }
});

export default router;
