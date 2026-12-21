import { db, hasDb, ready } from "@/server/db";
import { guarded } from "@/server/errors";
import { json, noDb, refreshInBackground } from "@/server/http";

export const maxDuration = 60;

/** Every Vault V2 created on RISE through the factory. */
export const GET = guarded("api_vaults", async () => {
  if (!hasDb()) return noDb();
  await ready();
  refreshInBackground();
  const rows = await db()`select address, asset, owner, created_block, created_ts from vaults order by created_block desc limit 200`;
  return json({ vaults: rows });
});
