import type { AbiEvent, Address, Hex, Log } from "viem";
import { getAbiItem } from "viem";
import { metric } from "@vercel/functions";
import { ADDR } from "@/lib/config";
import { vaultV2Abi } from "@/lib/abis/vaultV2Abi";
import { findDeployBlock, readVault } from "@/lib/reader";
import { readMarketDetail, vaultApy } from "@/lib/user";
import { db, getMeta, nowSec, ready, setMeta, withLease } from "./db";
import { factoryEvents, morphoEvents, serverClient } from "./chain";

// Vault events worth keeping: money in and out, and every curator/owner/allocator action.
const VAULT_EVENT_NAMES = [
  "Deposit", "Withdraw", "Submit", "Revoke", "Abdicate", "SetOwner", "SetCurator", "SetIsAllocator", "SetIsSentinel",
  "IncreaseAbsoluteCap", "DecreaseAbsoluteCap", "IncreaseRelativeCap", "DecreaseRelativeCap", "SetPerformanceFee",
  "SetManagementFee", "SetPerformanceFeeRecipient", "SetManagementFeeRecipient", "SetLiquidityAdapterAndData",
  "AddAdapter", "RemoveAdapter", "SetMaxRate", "Allocate", "Deallocate", "ForceDeallocate", "SetName", "SetSymbol",
  "IncreaseTimelock", "DecreaseTimelock", "SetAdapterRegistry", "SetForceDeallocatePenalty",
] as const;
const vaultEvents = VAULT_EVENT_NAMES.map((name) => getAbiItem({ abi: vaultV2Abi, name }) as AbiEvent);

const SNAPSHOT_EVERY = Number(process.env.SNAPSHOT_EVERY_SEC || 600);
const MAX_RANGE = BigInt(process.env.INDEX_MAX_BLOCK_RANGE || 100_000);

const lower = (a?: string | null) => (a ? a.toLowerCase() : null);
const jsonArgs = (args: unknown) => JSON.parse(JSON.stringify(args ?? {}, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));

type Row = {
  tx: string; log_index: number; block: string; ts: string | null; contract: string; kind: string;
  vault: string | null; market: string | null; account: string | null; caller: string | null;
  assets: string | null; shares: string | null; args: unknown;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
function toRow(l: any, ts: Map<bigint, bigint>): Row | undefined {
  const a = l.args ?? {};
  const base = {
    tx: l.transactionHash as string,
    log_index: Number(l.logIndex),
    block: String(l.blockNumber),
    ts: ts.has(l.blockNumber) ? String(ts.get(l.blockNumber)) : null,
    contract: lower(l.address)!,
    args: jsonArgs(a),
  };
  const addr = lower(l.address);
  if (addr === lower(ADDR.morpho)) {
    const m = { ...base, vault: null, market: lower(a.id), shares: a.shares !== undefined ? String(a.shares) : null };
    switch (l.eventName) {
      case "CreateMarket": return { ...m, kind: "create_market", account: null, caller: null, assets: null };
      case "Supply": return { ...m, kind: "supply", account: lower(a.onBehalf), caller: lower(a.caller), assets: String(a.assets) };
      case "Withdraw": return { ...m, kind: "withdraw", account: lower(a.onBehalf), caller: lower(a.caller), assets: String(a.assets) };
      case "Borrow": return { ...m, kind: "borrow", account: lower(a.onBehalf), caller: lower(a.caller), assets: String(a.assets) };
      case "Repay": return { ...m, kind: "repay", account: lower(a.onBehalf), caller: lower(a.caller), assets: String(a.assets) };
      case "SupplyCollateral": return { ...m, kind: "supply_collateral", account: lower(a.onBehalf), caller: lower(a.caller), assets: String(a.assets) };
      case "WithdrawCollateral": return { ...m, kind: "withdraw_collateral", account: lower(a.onBehalf), caller: lower(a.caller), assets: String(a.assets) };
      case "Liquidate": return { ...m, kind: "liquidate", account: lower(a.borrower), caller: lower(a.caller), assets: String(a.repaidAssets), shares: String(a.repaidShares) };
    }
    return undefined;
  }
  if (addr === lower(ADDR.vaultV2Factory)) {
    if (l.eventName !== "CreateVaultV2") return undefined;
    return { ...base, kind: "create_vault", vault: lower(a.newVaultV2), market: null, account: lower(a.owner), caller: null, assets: null, shares: null };
  }
  // a vault
  const v = { ...base, vault: addr, market: null as string | null };
  if (l.eventName === "Deposit") return { ...v, kind: "deposit", account: lower(a.onBehalf), caller: lower(a.sender), assets: String(a.assets), shares: String(a.shares) };
  if (l.eventName === "Withdraw") return { ...v, kind: "withdraw", account: lower(a.onBehalf), caller: lower(a.sender), assets: String(a.assets), shares: String(a.shares) };
  if (!VAULT_EVENT_NAMES.includes(l.eventName)) return undefined;
  const kind = l.eventName.replace(/[A-Z]/g, (c: string, i: number) => (i ? "_" : "") + c.toLowerCase());
  return { ...v, kind, account: null, caller: lower(a.sender), assets: a.assets !== undefined ? String(a.assets) : null, shares: null };
}

async function blockTimes(blocks: bigint[]): Promise<Map<bigint, bigint>> {
  const client = serverClient();
  const out = new Map<bigint, bigint>();
  const uniq = [...new Set(blocks)];
  for (let i = 0; i < uniq.length; i += 50) {
    const part = uniq.slice(i, i + 50);
    const res = await Promise.all(part.map((b) => client.getBlock({ blockNumber: b }).catch(() => undefined)));
    res.forEach((r, j) => r && out.set(part[j], r.timestamp));
  }
  return out;
}

async function fetchLogs(addresses: Address[], events: AbiEvent[], from: bigint, to: bigint): Promise<Log[]> {
  if (!addresses.length) return [];
  return (await serverClient().getLogs({ address: addresses, events, fromBlock: from, toBlock: to } as any)) as Log[];
}

async function store(logs: Log[]) {
  if (!logs.length) return 0;
  const ts = await blockTimes(logs.map((l) => l.blockNumber!));
  const rows = logs.map((l) => toRow(l, ts)).filter((r): r is Row => Boolean(r));
  const sql = db();
  for (const l of logs as any[]) {
    if (l.eventName === "CreateMarket" && lower(l.address) === lower(ADDR.morpho)) {
      const p = l.args.marketParams;
      await sql`insert into markets (id, loan, collateral, oracle, irm, lltv, created_block, created_ts)
        values (${lower(l.args.id)}, ${lower(p.loanToken)}, ${lower(p.collateralToken)}, ${lower(p.oracle)}, ${lower(p.irm)}, ${String(p.lltv)}, ${String(l.blockNumber)}, ${ts.has(l.blockNumber) ? String(ts.get(l.blockNumber)) : null})
        on conflict (id) do nothing`;
    }
    if (l.eventName === "CreateVaultV2" && lower(l.address) === lower(ADDR.vaultV2Factory)) {
      await sql`insert into vaults (address, asset, owner, created_block, created_ts)
        values (${lower(l.args.newVaultV2)}, ${lower(l.args.asset)}, ${lower(l.args.owner)}, ${String(l.blockNumber)}, ${ts.has(l.blockNumber) ? String(ts.get(l.blockNumber)) : null})
        on conflict (address) do nothing`;
    }
  }
  for (let i = 0; i < rows.length; i += 500) {
    const part = rows.slice(i, i + 500).map((r) => ({ ...r, args: sql.json(r.args as any) }));
    await sql`insert into events ${sql(part as any, "tx", "log_index", "block", "ts", "contract", "kind", "vault", "market", "account", "caller", "assets", "shares", "args")} on conflict do nothing`;
  }
  return rows.length;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

async function startBlock(): Promise<bigint> {
  const saved = await getMeta("cursor");
  if (saved) return BigInt(saved);
  if (process.env.INDEX_START_BLOCK) return BigInt(process.env.INDEX_START_BLOCK);
  // From Morpho's deployment block on RISE; needs an archive RPC. Falls back to recent history only.
  try {
    return await findDeployBlock(serverClient(), ADDR.morpho);
  } catch {
    const latest = await serverClient().getBlockNumber();
    return latest > BigInt(1_000_000) ? latest - BigInt(1_000_000) : BigInt(0);
  }
}

/** Reads new logs until caught up or out of time. Returns how far it got. */
export async function syncLogs(budgetMs: number) {
  const deadline = Date.now() + budgetMs;
  const client = serverClient();
  let from = await startBlock();
  const head = await client.getBlockNumber();
  let range = BigInt(10_000);
  let stored = 0;
  while (from <= head && Date.now() < deadline) {
    const to = from + range - BigInt(1) > head ? head : from + range - BigInt(1);
    const known = (await db()`select address from vaults`).map((r) => r.address as Address);
    let logs: Log[];
    try {
      logs = await fetchLogs([ADDR.morpho, ADDR.vaultV2Factory, ...known], [...morphoEvents, ...factoryEvents, ...vaultEvents], from, to);
    } catch (e) {
      if (range <= BigInt(100)) throw e;
      range = range / BigInt(4);
      continue;
    }
    stored += await store(logs);
    // vaults created in this range: pick up their own events from the creation block
    const fresh = (logs as { eventName?: string; args?: { newVaultV2?: Address }; address: string }[])
      .filter((l) => l.eventName === "CreateVaultV2" && lower(l.address) === lower(ADDR.vaultV2Factory))
      .map((l) => l.args!.newVaultV2!)
      .filter((a) => !known.some((k) => lower(k) === lower(a)));
    if (fresh.length) stored += await store(await fetchLogs(fresh, vaultEvents, from, to));
    from = to + BigInt(1);
    await setMeta("cursor", String(from));
    if (range < MAX_RANGE) range = range * BigInt(2) > MAX_RANGE ? MAX_RANGE : range * BigInt(2);
  }
  await setMeta("synced_at", String(nowSec()));
  metric("indexer.events_stored", stored);
  return { cursor: from, head, stored, caughtUp: from > head };
}

/** Records vault and market state every SNAPSHOT_EVERY seconds, for the history charts. */
export async function snapshot(force = false) {
  const last = Number((await getMeta("snapshot_at")) ?? 0);
  const now = nowSec();
  if (!force && now - last < SNAPSHOT_EVERY) return { skipped: true };
  const sql = db();
  const client = serverClient();
  const listed = (process.env.NEXT_PUBLIC_VAULTS ?? "").split(/[\s,]+/).filter(Boolean).map((a) => a.toLowerCase());
  const vaults = [...new Set([...listed, ...(await sql`select address from vaults order by created_block desc limit 30`).map((r) => r.address as string)])];
  let n = 0;
  for (const v of vaults) {
    try {
      const s = await readVault(client, v as Address, undefined, undefined, { history: false });
      const apy = vaultApy(s);
      const util = s.totalAssets > BigInt(0) ? s.markets.reduce((x, m) => x + Number(m.vaultSupply) * m.utilization, 0) / Number(s.totalAssets) : 0;
      await sql`insert into vault_snapshots (vault, ts, total_assets, total_supply, share_price, gross_apy, net_apy, utilization, idle)
        values (${v}, ${now}, ${String(s.totalAssets)}, ${String(s.totalSupply)}, ${String(s.sharePrice)}, ${apy.gross}, ${apy.net}, ${util}, ${String(s.idle)})
        on conflict do nothing`;
      n++;
    } catch {
      /* not a Vault V2 we can read; skip */
    }
  }
  const markets = (await sql`select id from markets order by created_block desc limit 200`).map((r) => r.id as Hex);
  const details = await Promise.all(markets.map((id) => readMarketDetail(client, id).catch(() => undefined)));
  for (const m of details) {
    if (!m) continue;
    const ok = (x: number) => (Number.isFinite(x) ? x : null);
    await sql`insert into market_snapshots (market, ts, total_supply, total_borrow, utilization, borrow_apy, supply_apy, rate_at_target, oracle_price)
      values (${m.id.toLowerCase()}, ${now}, ${String(m.totalSupplyAssets)}, ${String(m.totalBorrowAssets)}, ${ok(m.utilization)}, ${ok(m.borrowApy)}, ${ok(m.supplyApy)}, ${ok(m.rateAtTargetApr)}, ${m.oraclePrice !== undefined ? String(m.oraclePrice) : null})
      on conflict do nothing`;
    n++;
  }
  await setMeta("snapshot_at", String(now));
  return { snapshots: n };
}

/**
 * Brings the index up to date if it is older than maxAgeSec. Called by the schedule (long budget)
 * and by page reads (short budget), so data stays fresh even between scheduled runs.
 */
export async function ensureFresh(maxAgeSec: number, budgetMs: number) {
  await ready();
  const synced = Number((await getMeta("synced_at")) ?? 0);
  if (nowSec() - synced < maxAgeSec) return { fresh: true };
  const r = await withLease("index", Math.ceil(budgetMs / 1000) + 60, async () => {
    const logs = await syncLogs(budgetMs);
    const snaps = await snapshot();
    return { ...logs, ...snaps };
  });
  return r ?? { busy: true };
}
