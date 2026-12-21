import type { Address, Hex } from "viem";
import { morphoAbi } from "@/lib/abis/morphoAbi";
import { adapterAbi } from "@/lib/abis/adapterAbi";
import { ADDR } from "@/lib/config";
import { readMany } from "@/lib/reader";
import { readMarketDetail, toAssetsUp } from "@/lib/user";
import { db, hasDb, ready } from "@/server/db";
import { serverClient } from "@/server/chain";
import { guarded } from "@/server/errors";
import { isId, json, noDb, refreshInBackground } from "@/server/http";

export const maxDuration = 60;

const ORACLE = BigInt(10) ** BigInt(36);
const WAD = BigInt(10) ** BigInt(18);

/** Everyone who has borrowed or supplied in the market, with their live position and health. */
export const GET = guarded("api_market_positions", async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (!hasDb()) return noDb();
  const { id } = await ctx.params;
  if (!isId(id)) return Response.json({ error: "bad_id" }, { status: 400 });
  await ready();
  refreshInBackground();
  const client = serverClient();
  const m = await readMarketDetail(client, id as Hex);
  if (!m) return Response.json({ error: "not_found" }, { status: 404 });
  const sql = db();
  const accounts = (await sql`select account, bool_or(kind in ('supply_collateral','borrow')) as b, bool_or(kind = 'supply') as s
    from events where market = ${id.toLowerCase()} and account is not null group by account limit 400`) as unknown as { account: Address; b: boolean; s: boolean }[];
  const vaults = new Set((await sql`select address from vaults`).map((r) => r.address as string));
  const pos = await readMany(client, accounts.map((a) => ({ address: ADDR.morpho, abi: morphoAbi, functionName: "position", args: [id, a.account] })));
  const borrowers = [];
  const suppliers: { account: Address; assets: bigint; isVault: boolean; vault?: string }[] = [];
  for (let i = 0; i < accounts.length; i++) {
    const p = pos[i];
    if (!p) continue;
    const [supplyShares, borrowShares, collateral] = p as [bigint, bigint, bigint];
    const a = accounts[i].account;
    if (collateral > BigInt(0) || borrowShares > BigInt(0)) {
      const debt = toAssetsUp(borrowShares, m.totalBorrowAssets, m.totalBorrowShares);
      const maxDebt = m.oraclePrice ? (((collateral * m.oraclePrice) / ORACLE) * m.params.lltv) / WAD : BigInt(0);
      borrowers.push({ account: a, collateral, debt, hf: debt > BigInt(0) ? Number(maxDebt) / Number(debt) : null });
    }
    if (supplyShares > BigInt(0)) {
      const assets = (supplyShares * (m.totalSupplyAssets + BigInt(1))) / (m.totalSupplyShares + BigInt(1_000_000));
      suppliers.push({ account: a, assets, isVault: vaults.has(a.toLowerCase()), vault: vaults.has(a.toLowerCase()) ? a.toLowerCase() : undefined });
    }
  }
  // Vaults supply through their Morpho market adapter; show the vault behind it.
  const parents = await readMany(client, suppliers.map((s) => ({ address: s.account, abi: adapterAbi, functionName: "parentVault" })));
  suppliers.forEach((s, i) => {
    const v = parents[i] as Address | undefined;
    if (v && vaults.has(v.toLowerCase())) Object.assign(s, { isVault: true, vault: v.toLowerCase() });
  });
  borrowers.sort((x, y) => (y.debt > x.debt ? 1 : -1));
  suppliers.sort((x, y) => (y.assets > x.assets ? 1 : -1));
  return json({ borrowers, suppliers }, 20);
});
