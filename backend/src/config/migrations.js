import mongoose from 'mongoose';

const isMissingIndexError = (err) =>
  err?.code === 27 || err?.code === 26 || err?.codeName === 'IndexNotFound' || err?.codeName === 'NamespaceNotFound';

/**
 * Idempotent startup migrations. Safe to run on every boot.
 */
export async function runStartupMigrations() {
  const db = mongoose.connection.db;
  if (!db) return;
  const users = db.collection('users');

  // F01: a TTL index on refreshTokens.createdAt deletes the ENTIRE user document once any
  // token gets old. Drop it if a previous schema version created it.
  try {
    await users.dropIndex('refreshTokens.createdAt_1');
    console.log('[Migration] Dropped dangerous TTL index refreshTokens.createdAt_1');
  } catch (err) {
    if (!isMissingIndexError(err)) {
      console.warn('[Migration] Could not drop refreshTokens TTL index:', err?.message || err);
    }
  }

  // F24: legacy accounts stored the literal string "true" as their phone number
  try {
    const res = await users.updateMany({ phone: 'true' }, { $set: { phone: '' } });
    if (res.modifiedCount) console.log(`[Migration] Cleared ${res.modifiedCount} placeholder phone values`);
  } catch (err) {
    console.warn('[Migration] Phone cleanup failed:', err?.message || err);
  }
}
