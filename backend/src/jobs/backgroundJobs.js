import { runListingLifecycleSweep } from '../services/listingLifecycleService.js';
import { flushPendingSavedSearchPushes } from '../services/savedSearchService.js';
import { backfillListingLocations } from '../services/locationBackfillService.js';
import { invalidateListingsCache } from '../controllers/listingController.js';
import { backfillBumpedAt } from '../services/listingStatsService.js';
import { applyListingFixes } from './dataFixes.js';

const LIFECYCLE_INTERVAL_MS = 30 * 60 * 1000;
const SAVED_SEARCH_FLUSH_INTERVAL_MS = 10 * 60 * 1000;
let started = false;

/**
 * Starts the periodic jobs once per process. Every job is idempotent, so a restart or a second
 * instance only repeats no-op work. Set DISABLE_BACKGROUND_JOBS=true to turn them off (tests).
 */
export function startBackgroundJobs({ io = null } = {}) {
  if (started || process.env.DISABLE_BACKGROUND_JOBS === 'true') return;
  started = true;

  let lifecycleRunning = false;
  let flushRunning = false;

  const runLifecycle = () => {
    if (lifecycleRunning) return;
    lifecycleRunning = true;
    runListingLifecycleSweep({ io, onChanged: () => invalidateListingsCache() })
      .then((s) => {
        if (s.expired || s.prompted || s.backfilled) {
          console.log(`[Lifecycle] expired ${s.expired}, asked "still available" on ${s.prompted}, dated ${s.backfilled} older listings`);
        }
      })
      .catch((err) => console.warn('[Lifecycle] sweep failed:', err?.message || err))
      .finally(() => {
        lifecycleRunning = false;
      });
  };

  const runFlush = () => {
    if (flushRunning) return;
    flushRunning = true;
    flushPendingSavedSearchPushes()
      .catch((err) => console.warn('[SavedSearch] flush failed:', err?.message || err))
      .finally(() => {
        flushRunning = false;
      });
  };

  // Older listings get bumpedAt = createdAt so the "Newest" order stays natural (one quick update)
  setTimeout(() => {
    backfillBumpedAt()
      .then((n) => {
        if (n) {
          console.log(`[Bump] Dated ${n} older listings`);
          invalidateListingsCache();
        }
      })
      .catch((err) => console.warn('[Bump] backfill failed:', err?.message || err));
  }, 3000).unref?.();

  // Owner requested one-off listing corrections (idempotent)
  setTimeout(() => {
    applyListingFixes()
      .then((n) => {
        if (n) invalidateListingsCache();
      })
      .catch((err) => console.warn('[DataFix] failed:', err?.message || err));
  }, 5000).unref?.();

  setTimeout(() => {
    backfillListingLocations()
      .then(() => invalidateListingsCache())
      .catch((err) => console.warn('[Location] backfill failed:', err?.message || err));
  }, 15000).unref?.();

  setTimeout(runLifecycle, 60000).unref?.();
  setInterval(runLifecycle, LIFECYCLE_INTERVAL_MS).unref?.();
  setInterval(runFlush, SAVED_SEARCH_FLUSH_INTERVAL_MS).unref?.();
}
