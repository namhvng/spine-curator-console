import { db, hasDb, ready } from "@/server/db";
import { guarded } from "@/server/errors";
import { isId, json, noDb, rangeStart, refreshInBackground } from "@/server/http";

export const maxDuration = 60;

export const GET = guarded("api_market_history", async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (!hasDb()) return noDb();
  const { id } = await ctx.params;
  if (!isId(id)) return Response.json({ error: "bad_id" }, { status: 400 });
  await ready();
  refreshInBackground();
  const rows = await db()`select ts, total_supply, total_borrow, utilization, borrow_apy, supply_apy, rate_at_target, oracle_price
    from market_snapshots where market = ${id.toLowerCase()} and ts >= ${rangeStart(new URL(req.url))} order by ts`;
  return json({ points: rows }, 60);
});
