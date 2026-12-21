import { db, hasDb, ready } from "@/server/db";
import { guarded } from "@/server/errors";
import { isAddr, json, noDb, rangeStart, refreshInBackground } from "@/server/http";

export const maxDuration = 60;

export const GET = guarded("api_vault_history", async (req: Request, ctx: { params: Promise<{ address: string }> }) => {
  if (!hasDb()) return noDb();
  const { address } = await ctx.params;
  if (!isAddr(address)) return Response.json({ error: "bad_address" }, { status: 400 });
  await ready();
  refreshInBackground();
  const rows = await db()`select ts, total_assets, total_supply, share_price, gross_apy, net_apy, utilization, idle
    from vault_snapshots where vault = ${address.toLowerCase()} and ts >= ${rangeStart(new URL(req.url))} order by ts`;
  return json({ points: rows }, 60);
});
