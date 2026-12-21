import { db, hasDb, ready } from "@/server/db";
import { guarded } from "@/server/errors";
import { json, noDb, refreshInBackground } from "@/server/http";

export const maxDuration = 60;

/** Every Morpho market created on RISE. */
export const GET = guarded("api_markets", async () => {
  if (!hasDb()) return noDb();
  await ready();
  refreshInBackground();
  const rows = await db()`select id, loan, collateral, oracle, irm, lltv, created_block, created_ts from markets order by created_block desc limit 500`;
  return json({ markets: rows });
});
