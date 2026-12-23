import { NextResponse } from "next/server";
import { PRESETS } from "@/monad/core";

// How the suggested collateral is used on Morpho today. Morpho turns this API off on Jan 31, 2027; the page then shows dashes.
const BASE = process.env.MORPHO_API_URL || "https://api.morpho.org";
type M = { marketId: string; lltv: string; loanAsset: { symbol: string }; state: { collateralAssetsUsd: number | null; liquidityAssetsUsd: number | null; borrowAssetsUsd: number | null; utilization: number; borrowApy: number } | null };

export async function GET() {
  const ids = PRESETS.flatMap((p) => (p.market ? [p.market] : []));
  try {
    const r = await fetch(`${BASE}/graphql`, {
      method: "POST", headers: { "content-type": "application/json" }, next: { revalidate: 300 }, signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({ query: `query($ids:[String!]){markets(first:50,where:{chainId_in:[143],uniqueKey_in:$ids}){items{marketId lltv loanAsset{symbol} state{collateralAssetsUsd liquidityAssetsUsd borrowAssetsUsd utilization borrowApy}}}}`, variables: { ids } }),
    });
    const items = ((await r.json()).data?.markets?.items ?? []) as M[];
    if (!items.length) throw new Error("Morpho returned no markets");
    return NextResponse.json({ markets: Object.fromEntries(items.flatMap((m) => (m.state ? [[m.marketId.toLowerCase(), { loan: m.loanAsset.symbol, collateral: m.state.collateralAssetsUsd, available: m.state.liquidityAssetsUsd, borrowed: m.state.borrowAssetsUsd, used: m.state.utilization, rate: m.state.borrowApy }]] : []))) }, { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=3600" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed" }, { status: 502 });
  }
}
