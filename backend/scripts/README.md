# Backend one-off scripts

## mergeDuplicateConversations.js

Merges duplicate product chats (same listing, same buyer and seller) into one chat and backfills
`threadKey` on older chats so the unique index covers them.

It is a dry run unless you pass `--apply`. Nothing is written in a dry run.

1. Take a full database backup first, for example:

   ```
   mongodump --uri="$MONGODB_URI" --out=./backup-YYYYMMDD
   ```

2. Dry run and read the report:

   ```
   cd backend
   npm run merge:conversations
   ```

3. Apply:

   ```
   npm run merge:conversations -- --apply
   ```

   It also writes the affected chats to `duplicate-conversations-backup-<timestamp>.json`
   (change the path with `--backup-file=...`). That file is a convenience, not a replacement for
   the database backup.

Notes:

- The server does not need this script to start. The unique `threadKey` index only covers chats
  that have a `threadKey`, and new chats always get one, so existing duplicates cannot block it.
  If the index ever fails to build, the server logs a message and keeps running.
- Links to a merged duplicate (`/messages?conversationId=<old id>`) stop working after the merge,
  because only the oldest chat in each group is kept. Its messages are all moved to the kept chat.
