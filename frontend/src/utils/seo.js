import { resolveMediaUrl } from '../services/api';
import { formatPrice } from './format';

export const SITE_URL =
  (import.meta.env.VITE_SITE_URL || '').replace(/\/+$/, '') || 'https://obuy.com.ng';
const JSON_LD_ID = 'obuy-listing-jsonld';

const collapse = (text) => String(text || '').replace(/\s+/g, ' ').trim();

const truncate = (text, max) => {
  const clean = collapse(text);
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 3);
  const lastSpace = cut.lastIndexOf(' ');
  return `${lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut}...`;
};

const CONDITION_SCHEMA = {
  'brand-new': 'https://schema.org/NewCondition',
  'like-new': 'https://schema.org/UsedCondition',
  good: 'https://schema.org/UsedCondition',
  fair: 'https://schema.org/UsedCondition',
  'for-parts': 'https://schema.org/DamagedCondition',
};

/** Clean share line, e.g. `Dell Latitude 3190 - ₦170,000 on oBuy` */
export const buildListingShareText = (listing) =>
  `${collapse(listing?.title) || 'Listing'} - ${formatPrice(listing?.price, listing?.priceType)} on oBuy`;

export const buildListingShareUrl = (listing) =>
  `${typeof window !== 'undefined' ? window.location.origin : SITE_URL}/listing/${listing?._id || ''}`;

const setMetaContent = (selector, content) => {
  const el = document.head.querySelector(selector);
  if (!el) return null;
  const previous = el.getAttribute('content');
  el.setAttribute('content', content);
  return () => el.setAttribute('content', previous ?? '');
};

/**
 * Applies document title, meta description, canonical and Product (or Service)
 * JSON-LD for a listing. Returns a cleanup function that restores the defaults.
 */
export const applyListingSeo = (listing) => {
  if (typeof document === 'undefined' || !listing?._id) return () => {};

  const restorers = [];
  const previousTitle = document.title;
  const isService = listing.mode === 'service';
  const city = collapse(listing.location?.city) || 'Nigeria';
  const priceLabel = formatPrice(listing.price, listing.priceType);
  const canonicalUrl = `${SITE_URL}/listing/${listing._id}`;
  const description = truncate(listing.description, 180);

  document.title = `${truncate(listing.title, 90)} - ${priceLabel} in ${city} | oBuy`;

  const descRestore = setMetaContent('meta[name="description"]', description);
  if (descRestore) restorers.push(descRestore);

  const canonical = document.getElementById('canonical-link');
  if (canonical) {
    canonical.setAttribute('href', canonicalUrl);
    // On leave, point the canonical at whatever route the SPA navigated to
    restorers.push(() => canonical.setAttribute('href', `${SITE_URL}${window.location.pathname || '/'}`));
  }

  const images = (listing.images || [])
    .map((img) => resolveMediaUrl(img?.url))
    .filter(Boolean)
    .slice(0, 6);

  const offers = {
    '@type': 'Offer',
    url: canonicalUrl,
    priceCurrency: 'NGN',
    price: String(Number(listing.price) || 0),
    availability: listing.status === 'active' ? 'https://schema.org/InStock' : 'https://schema.org/SoldOut',
    areaServed: { '@type': 'City', name: city },
    ...(!isService && CONDITION_SCHEMA[listing.condition] ? { itemCondition: CONDITION_SCHEMA[listing.condition] } : {}),
  };

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': isService ? 'Service' : 'Product',
    name: collapse(listing.title),
    description: truncate(listing.description, 500),
    url: canonicalUrl,
    ...(images.length ? { image: images } : {}),
    category: collapse(listing.category),
    ...(isService
      ? { serviceType: collapse(listing.serviceType) || collapse(listing.category), areaServed: { '@type': 'City', name: city } }
      : { sku: String(listing._id) }),
    offers,
  };

  document.getElementById(JSON_LD_ID)?.remove();
  const script = document.createElement('script');
  script.type = 'application/ld+json';
  script.id = JSON_LD_ID;
  script.textContent = JSON.stringify(jsonLd).replace(/</g, '\\u003c');
  document.head.appendChild(script);

  return () => {
    document.title = previousTitle;
    script.remove();
    restorers.forEach((fn) => fn());
  };
};
