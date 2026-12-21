import { db, hasDb, ready } from "@/server/db";
import { guarded } from "@/server/errors";
import { isAddr, isId, json, noDb, refreshInBackground } from "@/server/http";

export const maxDuration = 60;

/** Supplies, borrows, repays, collateral moves and liquidations in a market; ?account= limits to one user. */
export const GET = guarded("api_market_activity", async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (!hasDb()) return noDb();
  const { id } = await ctx.params;
  if (!isId(id)) return Response.json({ error: "bad_id" }, { status: 400 });
  await ready();
  refreshInBackground();
  const url = new URL(req.url);
  const account = url.searchParams.get("account");
  const limit = Math.min(200, Number(url.searchParams.get("limit") ?? 50));
  const sql = db();
  const rows = await sql`select tx, log_index, block, ts, kind, account, caller, assets, shares, args from events
    where market = ${id.toLowerCase()} and kind <> 'create_market'
    ${account && isAddr(account) ? sql`and account = ${account.toLowerCase()}` : sql``}
    order by block desc, log_index desc limit ${limit}`;
  return json({ events: rows });
});
