import { getMeta, hasDb, ready, db } from "@/server/db";
import { guarded } from "@/server/errors";
import { json, noDb, refreshInBackground } from "@/server/http";
import { serverClient } from "@/server/chain";
import { hasBot } from "@/server/telegram";

export const maxDuration = 60;

/** How far the indexer has got. */
export const GET = guarded("api_status", async () => {
  if (!hasDb()) return noDb();
  await ready();
  refreshInBackground();
  const [cursor, synced, snap, head, counts] = await Promise.all([
    getMeta("cursor"), getMeta("synced_at"), getMeta("snapshot_at"),
    serverClient().getBlockNumber().catch(() => undefined),
    db()`select (select count(*) from events)::int as events, (select count(*) from vaults)::int as vaults, (select count(*) from markets)::int as markets`,
  ]);
  return json({ cursor, head, syncedAt: synced, snapshotAt: snap, ...counts[0], alerts: hasBot() }, 5);
});
