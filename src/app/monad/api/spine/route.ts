import { NextResponse } from "next/server";

// Spine's public backend, Monad only. Read-only, with fixed paths.
const BASE = process.env.SPINE_API_URL || "https://mainnet-api.spine.finance/v2";
const ADDR = /^0x[0-9a-fA-F]{40}$/;

async function get(path: string, revalidate: number) {
  const r = await fetch(`${BASE}/${path}`, { next: { revalidate }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`Spine API ${r.status}`);
  return (await r.json()).data ?? {};
}

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const kind = q.get("kind");
  const address = q.get("address") ?? "";
  try {
    if (kind === "lists") {
      const [v, all, s, t] = await Promise.allSettled([get("vaults?chainId=143", 60), get("vaults?chainId=143&env=all", 60), get("sub-vaults?chainId=143", 60), get("tokens/chain/143", 300)]);
      const ok = [v, all, s, t].every((r) => r.status === "fulfilled");
      const val = (r: PromiseSettledResult<Record<string, unknown>>, k: string) => (r.status === "fulfilled" ? (r.value[k] ?? []) : []);
      const listed = new Set((val(v, "vaults") as { address: string }[]).map((x) => x.address.toLowerCase()));
      // Vaults Spine knows but has not listed are for curators only.
      const vaults = (val(all, "vaults") as { address: string }[]).map((x) => ({ ...x, listed: listed.has(x.address.toLowerCase()) }));
      return NextResponse.json({ vaults: vaults.length ? vaults : val(v, "vaults"), subVaults: val(s, "subVaults"), tokens: val(t, "tokens"), ok }, ok ? { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=3600" } } : undefined);
    }
    if (!ADDR.test(address)) return NextResponse.json({ error: "Bad address" }, { status: 400 });
    if (kind === "history") {
      const unit = q.get("unit") === "hour" ? "hour" : "day";
      const d = await get(`historical-data?vaultAddress=${address}&chainId=143&timeUnit=${unit}&limit=${unit === "hour" ? 168 : 180}`, 300);
      return NextResponse.json({ rows: d.historicalData ?? [] });
    }
    if (kind === "oracle") {
      const d = await get(`oracle/143?tokenAddress=${address}`, 300);
      return NextResponse.json({ oracles: d.oracles ?? [] });
    }
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed" }, { status: 502 });
  }
  return NextResponse.json({ error: "Unknown kind" }, { status: 400 });
}
