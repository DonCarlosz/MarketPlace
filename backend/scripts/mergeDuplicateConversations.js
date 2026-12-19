#!/usr/bin/env node
/**
 * One-off: merge duplicate product chats (same listing, same two people) and backfill threadKey.
 *
 * SAFE BY DEFAULT: without --apply this is a dry run. It only reads and prints what it would do.
 *
 * Before running with --apply:
 *   1. Take a full database backup, for example:
 *        mongodump --uri="$MONGODB_URI" --out=./backup-$(date +%Y%m%d-%H%M)
 *   2. Run the dry run first and read the report.
 *
 * Usage (from the backend folder):
 *   npm run merge:conversations                  # dry run
 *   npm run merge:conversations -- --apply       # merge and backfill
 *   npm run merge:conversations -- --apply --backup-file=./dup-chats-backup.json
 *
 * Uses MONGODB_URI from the environment (or backend/.env).
 *
 * What --apply does for each group of duplicates:
 *   - Keeps the oldest chat (so the original buyer/seller roles stay the same).
 *   - Moves every message from the other chats into the kept chat.
 *   - Turns each duplicate's "clear chat" date into per-user hidden messages, so nothing a user
 *     cleared comes back.
 *   - Status becomes the most open one (accepted, then pending, then declined).
 *   - lastMessage / lastMessageAt come from the newest chat; pins and unread marks are combined;
 *     the chat stays hidden for a user only if they hid every copy.
 *   - Deletes the now empty duplicate chats.
 * Then it sets threadKey on every older chat that does not have one and builds the unique index.
 * Before changing anything it writes the affected chats to a JSON file (default
 * ./duplicate-conversations-backup-<timestamp>.json). That file is a convenience, not a
 * replacement for a real database backup.
 */
import 'dotenv/config';
import fs from 'fs';
import mongoose from 'mongoose';
import Conversation, { buildThreadKey } from '../src/models/Conversation.js';
import Message from '../src/models/Message.js';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const backupArg = args.find((a) => a.startsWith('--backup-file='));
const BACKUP_FILE = backupArg
  ? backupArg.split('=').slice(1).join('=')
  : `./duplicate-conversations-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;

const STATUS_RANK = { accepted: 3, pending: 2, declined: 1 };
const idStr = (v) => (v?._id || v)?.toString();
const uniqIds = (lists) => [...new Set(lists.flat().filter(Boolean).map(idStr))];

const main = async () => {
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/local_marketplace';
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  console.log(`Connected to ${mongoose.connection.host}/${mongoose.connection.name}`);
  console.log(APPLY ? 'MODE: APPLY (changes will be written)' : 'MODE: DRY RUN (nothing will be written)');

  const all = await Conversation.find({})
    .select('_id participants listing threadKey status createdAt lastMessage lastMessageAt deletedBy pinnedBy markedUnreadBy clearedAt senderMessageCount')
    .lean();

  const groups = new Map();
  let skipped = 0;
  for (const c of all) {
    const ids = uniqIds([c.participants || []]);
    const key = ids.length === 2 ? buildThreadKey(c.listing, ids[0], ids[1]) : null;
    if (!key) {
      skipped += 1;
      continue;
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }

  const dupGroups = [...groups.entries()].filter(([, list]) => list.length > 1);
  const needsKey = [...groups.entries()].filter(([key, list]) => list.length === 1 && list[0].threadKey !== key);

  console.log(`Chats scanned: ${all.length}`);
  console.log(`Chats skipped (no listing or not two distinct people): ${skipped}`);
  console.log(`Duplicate groups: ${dupGroups.length} (${dupGroups.reduce((n, [, l]) => n + l.length - 1, 0)} extra chats)`);
  console.log(`Single chats missing threadKey: ${needsKey.length}`);

  for (const [key, list] of dupGroups) {
    const sorted = [...list].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    const counts = await Promise.all(sorted.map((c) => Message.countDocuments({ conversation: c._id })));
    console.log(`- ${key}: keep ${sorted[0]._id} (${counts[0]} msgs), merge ${sorted
      .slice(1)
      .map((c, i) => `${c._id} (${counts[i + 1]} msgs)`)
      .join(', ')}`);
  }

  if (!APPLY) {
    console.log('Dry run finished. Take a database backup, then re-run with --apply to make these changes.');
    await mongoose.disconnect();
    return;
  }

  // Local JSON copy of every chat this run will touch
  const affected = dupGroups.flatMap(([, list]) => list);
  fs.writeFileSync(BACKUP_FILE, JSON.stringify({ createdAt: new Date().toISOString(), conversations: affected }, null, 2));
  console.log(`Wrote ${affected.length} affected chats to ${BACKUP_FILE}`);

  let merged = 0;
  for (const [key, list] of dupGroups) {
    const sorted = [...list].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    const keeper = sorted[0];
    const dups = sorted.slice(1);
    const dupIds = dups.map((d) => d._id);

    // Respect each user's "clear chat" on ALL threads (including keeper) before moving messages,
    // then clear keeper.clearedAt so merged messages from duplicates aren't accidentally hidden.
    for (const thread of sorted) {
      const cleared = thread.clearedAt || {};
      for (const [userId, date] of Object.entries(cleared)) {
        if (!date) continue;
        await Message.updateMany(
          { conversation: thread._id, createdAt: { $lte: new Date(date) } },
          { $addToSet: { deletedFor: new mongoose.Types.ObjectId(userId) } }
        );
      }
    }

    await Message.updateMany({ conversation: { $in: dupIds } }, { $set: { conversation: keeper._id } });

    const withLastMsg = sorted.filter((c) => Boolean(c.lastMessage));
    const newestSource = withLastMsg.length ? withLastMsg : sorted;
    const newest = [...newestSource].sort(
      (a, b) => new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0)
    )[0];
    const bestStatus = sorted.reduce(
      (best, c) => ((STATUS_RANK[c.status] || 0) > (STATUS_RANK[best] || 0) ? c.status : best),
      keeper.status
    );
    const hiddenForAll = sorted
      .map((c) => new Set((c.deletedBy || []).map(idStr)))
      .reduce((acc, set) => new Set([...acc].filter((x) => set.has(x))));

    await Conversation.deleteMany({ _id: { $in: dupIds } });
    await Conversation.updateOne(
      { _id: keeper._id },
      {
        $set: {
          threadKey: key,
          status: bestStatus,
          lastMessage: newest.lastMessage || keeper.lastMessage,
          lastMessageAt: newest.lastMessageAt || keeper.lastMessageAt,
          clearedAt: {},
          pinnedBy: uniqIds(sorted.map((c) => c.pinnedBy || [])),
          markedUnreadBy: uniqIds(sorted.map((c) => c.markedUnreadBy || [])),
          deletedBy: [...hiddenForAll],
          senderMessageCount: Math.max(...sorted.map((c) => c.senderMessageCount || 0)),
        },
      }
    );
    merged += dups.length;
  }
  console.log(`Merged ${merged} duplicate chats.`);

  let keyed = 0;
  for (const [key, list] of needsKey) {
    try {
      await Conversation.updateOne({ _id: list[0]._id }, { $set: { threadKey: key } });
      keyed += 1;
    } catch (err) {
      console.error(`Could not set threadKey on ${list[0]._id}: ${err.message}`);
    }
  }
  console.log(`Backfilled threadKey on ${keyed} chats.`);

  try {
    // createIndexes only adds missing indexes. It never drops existing ones.
    await Conversation.createIndexes();
    console.log('Conversation indexes created (threadKey_unique included).');
  } catch (err) {
    console.error(`Index creation failed: ${err.message}`);
  }

  await mongoose.disconnect();
  console.log('Done.');
};

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
