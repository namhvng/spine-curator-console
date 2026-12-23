import { NextResponse } from "next/server";

// Vaults Morpho lists on Monad for one deposit asset. Morpho's V2 list holds listed vaults only.
// Its V1 list says nothing about listing, so V1 vaults are left out.
const BASE = process.env.MORPHO_API_URL || "https://api.morpho.org";
const ADDR = /^0x[0-9a-fA-F]{40}$/;
type Item = { chain_id: number; vault_address: string; asset_address: string; name: string | null; symbol: string | null };

async function get(path: string) {
  const r = await fetch(`${BASE}/${path}`, { next: { revalidate: 300 }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`Morpho API ${r.status}`);
  return r.json();
}

export async function GET(req: Request) {
  const asset = new URL(req.url).searchParams.get("asset") ?? "";
  if (!ADDR.test(asset)) return NextResponse.json({ error: "Bad address" }, { status: 400 });
  try {
    const { data } = (await get(`v0/vaults-v2?chain_ids=143&limit=1000`)) as { data: Item[] };
    const mine = data.filter((x) => x.chain_id === 143 && x.asset_address.toLowerCase() === asset.toLowerCase());
    const vaults = await Promise.all(mine.map(async (x) => {
      const [state, apy] = await Promise.allSettled([get(`v1/vaults-v2/143:${x.vault_address}/state`), get(`v1/vaults-v2/143:${x.vault_address}/apy-averages?lookback=seven_days`)]);
      const s = state.status === "fulfilled" ? state.value.data : undefined;
      return { address: x.vault_address, name: x.name ?? x.vault_address, symbol: x.symbol ?? "", total: s?.total_assets ?? "0", withdrawable: s?.withdrawable_assets ?? "0", apy: apy.status === "fulfilled" ? (apy.value.data?.apy ?? null) : null };
    }));
    return NextResponse.json({ vaults: vaults.sort((a, b) => (BigInt(b.total) > BigInt(a.total) ? 1 : -1)) }, vaults.every((x) => x.apy !== null) ? { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=3600" } } : undefined);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed" }, { status: 502 });
  }
}
