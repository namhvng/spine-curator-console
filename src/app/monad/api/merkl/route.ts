import { NextResponse } from "next/server";
import { AAVE } from "@/monad/core";

// Live Merkl rewards on Monad for a list of vaults: the yearly rate in percent, on top of the vault's own yield.
const BASE = process.env.MERKL_API_URL || "https://api.merkl.xyz/v4";
const ADDR = /^0x[0-9a-f]{40}$/;
type Opp = { type: string; status: string; identifier: string; explorerAddress?: string | null; tvl?: number; dailyRewards?: number; rewardsRecord?: { breakdowns?: { token: { symbol: string } }[] }; campaigns?: { startTimestamp: number; endTimestamp: number; dailyRewards: number }[] };

async function opportunities(query: string): Promise<Opp[]> {
  const r = await fetch(`${BASE}/opportunities?chainId=143&campaigns=true&${query}`, { next: { revalidate: 300 }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`Merkl API ${r.status}`);
  return r.json();
}

type UserReward = { amount: string; claimed: string; pending: string; proofs?: string[]; token: { address: string; symbol: string; decimals: number } };
/** What one address has earned at Merkl on Monad, with the proofs a claim needs. */
async function earned(who: string) {
  const r = await fetch(`${BASE}/users/${who}/rewards?chainId=143`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`Merkl API ${r.status}`);
  const all = (await r.json()) as { rewards?: UserReward[] }[];
  return all.flatMap((c) => c.rewards ?? []).map((x) => ({ token: x.token.address, symbol: x.token.symbol, decimals: x.token.decimals, amount: x.amount, claimed: x.claimed, pending: x.pending, proofs: x.proofs ?? [] }));
}

export async function GET(req: Request) {
  const who = new URL(req.url).searchParams.get("earner")?.toLowerCase();
  if (who) {
    if (!ADDR.test(who)) return NextResponse.json({ error: "Bad address" }, { status: 400 });
    return earned(who).then((owed) => NextResponse.json({ owed }), (e) => NextResponse.json({ error: e instanceof Error ? e.message : "Failed" }, { status: 502 }));
  }
  const list = [...new Set((new URL(req.url).searchParams.get("vaults") ?? "").toLowerCase().split(",").filter(Boolean))];
  if (!list.length || list.length > 40 || !list.every((a) => ADDR.test(a))) return NextResponse.json({ error: "Bad addresses" }, { status: 400 });
  try {
    const rows = await Promise.all(list.map(async (a) => {
      // Aave's wrapper is paid at the pool's rate. Merkl's own figure for the wrapper is meaningless while it is nearly empty.
      const aave = AAVE.markets.find((m) => m.address.toLowerCase() === a);
      const found = aave
        ? (await opportunities("status=LIVE&mainProtocolId=aave&items=100")).filter((o) => o.type === "AAVE_NET_LENDING" && o.explorerAddress?.toLowerCase() === aave.aToken.toLowerCase())
        : (await opportunities(`search=${a}`)).filter((o) => o.identifier?.toLowerCase() === a);
      // Merkl's "apr" sometimes includes the pool's own yield, so work the reward part out from what is paid.
      const paid = found.filter((o) => o.status === "LIVE" && (o.dailyRewards ?? 0) > 0 && (o.tvl ?? 0) > 0);
      const apr = paid.reduce((s, o) => s + (o.dailyRewards! * 36500) / o.tvl!, 0);
      // Each campaign's dates and daily pay in dollars, for the history chart.
      const runs = found.flatMap((o) => (o.campaigns ?? []).map((c) => [Number(c.startTimestamp), Number(c.endTimestamp), c.dailyRewards ?? 0]));
      return [a, { apr, tvl: paid.reduce((s, o) => Math.max(s, o.tvl!), 0), runs, tokens: [...new Set(paid.flatMap((o) => (o.rewardsRecord?.breakdowns ?? []).map((b) => b.token.symbol)))] }] as const;
    }));
    return NextResponse.json({ rewards: Object.fromEntries(rows) }, { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=3600" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed" }, { status: 502 });
  }
}
