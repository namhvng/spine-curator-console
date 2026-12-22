import { NextResponse } from "next/server";
import { AAVE } from "@/monad/core";

// Live Merkl rewards on Monad for a list of vaults: the yearly rate in percent, on top of the vault's own yield.
const BASE = process.env.MERKL_API_URL || "https://api.merkl.xyz/v4";
const ADDR = /^0x[0-9a-f]{40}$/;
type Opp = { type: string; status: string; identifier: string; explorerAddress?: string | null; tvl?: number; dailyRewards?: number; rewardsRecord?: { breakdowns?: { token: { symbol: string } }[] } };

async function live(query: string): Promise<Opp[]> {
  const r = await fetch(`${BASE}/opportunities?chainId=143&status=LIVE&${query}`, { next: { revalidate: 300 }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`Merkl API ${r.status}`);
  return r.json();
}

export async function GET(req: Request) {
  const list = [...new Set((new URL(req.url).searchParams.get("vaults") ?? "").toLowerCase().split(",").filter(Boolean))];
  if (!list.length || list.length > 40 || !list.every((a) => ADDR.test(a))) return NextResponse.json({ error: "Bad addresses" }, { status: 400 });
  try {
    const rows = await Promise.all(list.map(async (a) => {
      // Aave's wrapper is paid at the pool's rate. Merkl's own figure for the wrapper is meaningless while it is nearly empty.
      const aave = AAVE.markets.find((m) => m.address.toLowerCase() === a);
      const found = aave
        ? (await live("mainProtocolId=aave&items=100")).filter((o) => o.type === "AAVE_NET_LENDING" && o.explorerAddress?.toLowerCase() === aave.aToken.toLowerCase())
        : (await live(`search=${a}`)).filter((o) => o.identifier?.toLowerCase() === a);
      // Merkl's "apr" sometimes includes the pool's own yield, so work the reward part out from what is paid.
      const paid = found.filter((o) => o.status === "LIVE" && (o.dailyRewards ?? 0) > 0 && (o.tvl ?? 0) > 0);
      const apr = paid.reduce((s, o) => s + (o.dailyRewards! * 36500) / o.tvl!, 0);
      return [a, { apr, tokens: [...new Set(paid.flatMap((o) => (o.rewardsRecord?.breakdowns ?? []).map((b) => b.token.symbol)))] }] as const;
    }));
    return NextResponse.json({ rewards: Object.fromEntries(rows) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed" }, { status: 502 });
  }
}
