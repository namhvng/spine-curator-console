import { db, hasDb, ready } from "@/server/db";
import { guarded } from "@/server/errors";
import { isAddr, json, noDb, refreshInBackground } from "@/server/http";

export const maxDuration = 60;

/** Deposits, withdrawals and curator actions on a vault; ?account= limits to one depositor. */
export const GET = guarded("api_vault_activity", async (req: Request, ctx: { params: Promise<{ address: string }> }) => {
  if (!hasDb()) return noDb();
  const { address } = await ctx.params;
  if (!isAddr(address)) return Response.json({ error: "bad_address" }, { status: 400 });
  await ready();
  refreshInBackground();
  const url = new URL(req.url);
  const account = url.searchParams.get("account");
  const kind = url.searchParams.get("kind"); // "flows" | "curator" | null
  const limit = Math.min(200, Number(url.searchParams.get("limit") ?? 50));
  const sql = db();
  const rows = await sql`select tx, log_index, block, ts, kind, account, caller, assets, shares, args from events
    where vault = ${address.toLowerCase()}
    ${account && isAddr(account) ? sql`and account = ${account.toLowerCase()}` : sql``}
    ${kind === "flows" ? sql`and kind in ('deposit','withdraw')` : kind === "curator" ? sql`and kind not in ('deposit','withdraw','create_vault')` : sql``}
    order by block desc, log_index desc limit ${limit}`;
  return json({ events: rows });
});
