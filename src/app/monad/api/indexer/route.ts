import { NextResponse } from "next/server";

// Spine's Monad indexer. Only the queries below can be run.
const URL_ = process.env.SPINE_INDEXER_URL || "https://indexer.spine.finance/subgraphs/name/monad";
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const page = (n: number) => `first: ${n}, orderBy: blockTimestamp, orderDirection: desc`;

const Q: Record<string, (a: string) => string> = {
  vaults: () => `{ spineVaultCreateds(first: 1000, orderBy: blockTimestamp, orderDirection: desc) { spineVaultAddress blockTimestamp } }`,
  created: (a) => `{ spineVaultCreateds(first: 1, where: { spineVaultAddress: "${a}" }) { blockTimestamp transactionHash } }`,
  suppliers: (a) => `{ deposits(${page(1000)}, where: { source: "${a}" }) { owner } }`,
  timelocks: (a) => `{
    submitted: timelockSubmitteds(${page(200)}, where: { source: "${a}" }) { user data executableAt expiresAt blockTimestamp transactionHash }
    accepted: timelockAccepteds(${page(200)}, where: { source: "${a}" }) { data blockTimestamp }
    revoked: timelockRevokeds(${page(200)}, where: { source: "${a}" }) { data blockTimestamp } }`,
  collaterals: (a) => `{ collateralSets(${page(200)}, where: { source: "${a}" }) { collateralToken } }`,
  borrows: (a) => `{ borroweds(${page(1000)}, where: { source: "${a}" }) { user collateralToken maturity interestRate debtAmount assetAmountOut blockTimestamp transactionHash } }`,
  lends: (a) => `{ deposits(${page(100)}, where: { source: "${a}" }) { owner assets blockTimestamp transactionHash } withdraws(${page(100)}, where: { source: "${a}" }) { owner assets blockTimestamp transactionHash } }`,
};

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const make = Q[q.get("kind") ?? ""];
  const a = (q.get("address") ?? "").toLowerCase();
  if (!make || (q.get("kind") !== "vaults" && !ADDR.test(a))) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  try {
    const r = await fetch(URL_, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query: make(a) }), ...(["collaterals", "vaults", "created"].includes(q.get("kind")!) ? { next: { revalidate: 30 } } : { cache: "no-store" as const }), signal: AbortSignal.timeout(10_000) });
    const j = await r.json();
    if (!r.ok || !j.data) throw new Error(j.errors?.[0]?.message ?? `Indexer ${r.status}`);
    return NextResponse.json(j.data);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed" }, { status: 502 });
  }
}
