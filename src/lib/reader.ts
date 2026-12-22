import type { Abi, Address, Hex, PublicClient } from "viem";
import { decodeAbiParameters, parseEventLogs, zeroAddress } from "viem";
import { vaultV2Abi } from "./abis/vaultV2Abi";
import { adapterAbi } from "./abis/adapterAbi";
import { morphoAbi } from "./abis/morphoAbi";
import { irmAbi } from "./abis/irmAbi";
import { erc20Abi } from "./abis/erc20Abi";
import { publicAllocatorAbi } from "./abis/publicAllocatorAbi";
import { adapterFactoryAbi } from "./abis/adapterFactoryAbi";
import { ADDR } from "./config";
import { ADAPTER_SELECTORS, VAULT_SELECTORS } from "./actions";
import { adapterIdData, capId, collateralIdData, decodeMarketData, marketIdData, marketParamsComponents, morphoMarketId, type MarketParams } from "./ids";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Call = { address: Address; abi: Abi | readonly unknown[]; functionName: string; args?: readonly unknown[] };

/** Batched reads through Multicall3, falling back to one call at a time. Failed reads come back as undefined. */
export async function readMany(client: PublicClient, calls: Call[]): Promise<any[]> {
  if (calls.length === 0) return [];
  if (client.chain?.contracts?.multicall3) {
    try {
      const res = await client.multicall({ contracts: calls as any, allowFailure: true });
      return res.map((r: any) => (r.status === "success" ? r.result : undefined));
    } catch {
      /* fall through */
    }
  }
  return Promise.all(calls.map((c) => client.readContract(c as any).catch(() => undefined)));
}

export type TokenInfo = { address: Address; symbol: string; decimals: number };

export async function readTokens(client: PublicClient, tokens: Address[]): Promise<Record<string, TokenInfo>> {
  const uniq = [...new Set(tokens.map((t) => t.toLowerCase()))].filter((t) => t !== zeroAddress) as Address[];
  const res = await readMany(
    client,
    uniq.flatMap((t) => [
      { address: t, abi: erc20Abi, functionName: "symbol" },
      { address: t, abi: erc20Abi, functionName: "decimals" },
    ]),
  );
  const out: Record<string, TokenInfo> = {};
  uniq.forEach((t, i) => {
    out[t] = { address: t, symbol: res[2 * i] ?? "?", decimals: Number(res[2 * i + 1] ?? 18) };
  });
  return out;
}

// ---------- Logs ----------
export async function getLogsChunked(
  client: PublicClient,
  address: Address | Address[],
  fromBlock: bigint,
  toBlock: bigint,
  onProgress?: (p: number) => void,
) {
  const logs: any[] = [];
  let chunk = BigInt(50_000);
  let start = fromBlock;
  while (start <= toBlock) {
    const end = start + chunk - BigInt(1) > toBlock ? toBlock : start + chunk - BigInt(1);
    try {
      const l = await client.getLogs({ address, fromBlock: start, toBlock: end } as any);
      logs.push(...l);
      start = end + BigInt(1);
      if (chunk < BigInt(200_000)) chunk = chunk * BigInt(2);
      onProgress?.(Number(((start - fromBlock) * BigInt(100)) / (toBlock - fromBlock + BigInt(1))));
    } catch (e) {
      if (chunk <= BigInt(500)) throw e;
      chunk = chunk / BigInt(4);
    }
  }
  return logs;
}

/** Finds the block a contract was deployed in by binary search on eth_getCode (needs an archive RPC). */
export async function findDeployBlock(client: PublicClient, address: Address): Promise<bigint> {
  const latest = await client.getBlockNumber({ cacheTime: 0 });
  let lo = BigInt(0);
  let hi = latest;
  const code = await client.getCode({ address, blockNumber: hi });
  if (!code || code === "0x") throw new Error("No contract at this address");
  while (lo < hi) {
    const mid = (lo + hi) / BigInt(2);
    const c = await client.getCode({ address, blockNumber: mid });
    if (c && c !== "0x") hi = mid;
    else lo = mid + BigInt(1);
  }
  return lo;
}

// ---------- Vault snapshot ----------
export type Pending = {
  scope: "vault" | "adapter";
  target: Address;
  selector: Hex;
  name: string;
  data: Hex;
  executableAt: bigint;
  /** when it was submitted, from the Submit log */
  submittedBlock?: bigint;
  submittedAt?: number;
  txHash?: Hex;
};

export type TimelockEvent = {
  kind: "Submitted" | "Accepted" | "Declined";
  scope: "vault" | "adapter";
  target: Address;
  name: string;
  data: Hex;
  block: bigint;
  txHash: Hex;
  ts?: number;
  executableAt?: bigint;
};

export type CapRow = { id: Hex; idData: Hex; kind: "adapter" | "collateral" | "market" | "other"; label: string; absoluteCap: bigint; relativeCap: bigint; allocation: bigint; market?: MarketParams };

export type MarketRow = {
  id: Hex;
  params: MarketParams;
  loan: TokenInfo;
  collateral: TokenInfo;
  totalSupplyAssets: bigint;
  totalBorrowAssets: bigint;
  fee: bigint;
  utilization: number;
  borrowApy: number;
  supplyApy: number;
  rateAtTargetApr: number;
  vaultSupply: bigint;
  capIdData: Hex;
};

export type VaultSnapshot = {
  vault: Address;
  name: string;
  symbol: string;
  asset: TokenInfo;
  owner: Address;
  curator: Address;
  totalAssets: bigint;
  totalSupply: bigint;
  sharePrice: bigint;
  performanceFee: bigint;
  performanceFeeRecipient: Address;
  managementFee: bigint;
  managementFeeRecipient: Address;
  maxRate: bigint;
  adapterRegistry: Address;
  liquidityAdapter: Address;
  liquidityData: Hex;
  gates: { receiveShares: Address; sendShares: Address; receiveAssets: Address; sendAssets: Address };
  adapters: { address: Address; isBlue: boolean; realAssets: bigint; forceDeallocatePenalty: bigint; timelocks: { name: string; selector: Hex; timelock: bigint; abdicated: boolean }[]; skimRecipient?: Address }[];
  timelocks: { name: string; selector: Hex; timelock: bigint; abdicated: boolean }[];
  allocators: Address[];
  sentinels: Address[];
  caps: CapRow[];
  markets: MarketRow[];
  pending: Pending[];
  timelockHistory: TimelockEvent[];
  publicAllocator: {
    canPullFromIdle: boolean;
    penalty: bigint;
    isAllocator: boolean;
    adapterActive: boolean;
    /** per Morpho market id: the Public Allocator's own cap and whether borrowers may pull from it */
    markets: Record<string, { cap: bigint; canPull: boolean }>;
  };
  idle: bigint;
  logsFrom?: bigint;
  logsError?: string;
};

const SECONDS_PER_YEAR = 31_536_000;
const toApy = (ratePerSecond: bigint) => Math.expm1((Number(ratePerSecond) / 1e18) * SECONDS_PER_YEAR);

function decodeMarketIdData(idData: Hex): { adapter: Address; params: MarketParams } | undefined {
  try {
    const [tag, adapter, params] = decodeAbiParameters(
      [{ type: "string" }, { type: "address" }, { type: "tuple", components: marketParamsComponents }],
      idData,
    ) as unknown as [string, Address, MarketParams];
    if (tag !== "this/marketParams") return undefined;
    return { adapter, params };
  } catch {
    return undefined;
  }
}
function decodeTagAddress(idData: Hex): { tag: string; addr: Address } | undefined {
  try {
    const [tag, addr] = decodeAbiParameters([{ type: "string" }, { type: "address" }], idData) as [string, Address];
    return { tag, addr };
  } catch {
    return undefined;
  }
}

export async function readVault(
  client: PublicClient,
  vault: Address,
  fromBlock: bigint | undefined,
  onProgress?: (msg: string) => void,
  opts: { history?: boolean } = {},
): Promise<VaultSnapshot> {
  const withHistory = opts.history !== false;
  const v = (functionName: string, args?: readonly unknown[]) => ({ address: vault, abi: vaultV2Abi, functionName, args });
  onProgress?.("Reading vault");
  const base = await readMany(client, [
    v("name"), v("symbol"), v("asset"), v("owner"), v("curator"), v("totalAssets"), v("totalSupply"),
    v("performanceFee"), v("performanceFeeRecipient"), v("managementFee"), v("managementFeeRecipient"), v("maxRate"),
    v("adapterRegistry"), v("liquidityAdapter"), v("liquidityData"), v("receiveSharesGate"), v("sendSharesGate"),
    v("receiveAssetsGate"), v("sendAssetsGate"), v("adaptersLength"), v("convertToAssets", [BigInt(10) ** BigInt(18)]),
  ]);
  if (base[2] === undefined) throw new Error("This address is not a Morpho Vault V2 (asset() failed)");
  const [name, symbol, asset, owner, curator, totalAssets, totalSupply, performanceFee, performanceFeeRecipient, managementFee, managementFeeRecipient, maxRate, adapterRegistry, liquidityAdapter, liquidityData, rsg, ssg, rag, sag, adaptersLength, sharePrice] = base;

  const n = Number(adaptersLength ?? 0);
  const adapterAddrs: Address[] = await readMany(client, Array.from({ length: n }, (_, i) => v("adapters", [BigInt(i)])));
  const tl = await readMany(client, VAULT_SELECTORS.flatMap((s) => [v("timelock", [s.selector]), v("abdicated", [s.selector])]));
  const timelocks = VAULT_SELECTORS.map((s, i) => ({ name: s.name, selector: s.selector, timelock: tl[2 * i] ?? BigInt(0), abdicated: Boolean(tl[2 * i + 1]) }));

  // Which adapters are Morpho Market V1 adapters (Blue), and their own settings
  const isBlue = await readMany(client, adapterAddrs.map((a) => ({ address: ADDR.marketAdapterFactory, abi: adapterFactoryAbi, functionName: "isMorphoMarketV1AdapterV2", args: [a] })));
  const adapters = [];
  for (let i = 0; i < adapterAddrs.length; i++) {
    const a = adapterAddrs[i];
    const ad = (functionName: string, args?: readonly unknown[]) => ({ address: a, abi: adapterAbi, functionName, args });
    const blue = Boolean(isBlue[i]);
    const r = await readMany(client, [
      ad("realAssets"), v("forceDeallocatePenalty", [a]), ad("skimRecipient"),
      ...ADAPTER_SELECTORS.flatMap((s) => [ad("timelock", [s.selector]), ad("abdicated", [s.selector])]),
    ]);
    adapters.push({
      address: a,
      isBlue: blue,
      realAssets: r[0] ?? BigInt(0),
      forceDeallocatePenalty: r[1] ?? BigInt(0),
      skimRecipient: r[2],
      timelocks: blue ? ADAPTER_SELECTORS.map((s, j) => ({ name: s.name, selector: s.selector, timelock: r[3 + 2 * j] ?? BigInt(0), abdicated: Boolean(r[4 + 2 * j]) })) : [],
    });
  }

  // ---- Event history: pending actions, role holders, cap ids ----
  const idDatas = new Map<string, Hex>();
  const allocatorSet = new Set<string>();
  const sentinelSet = new Set<string>();
  const submitted = new Map<string, Pending>();
  const history: TimelockEvent[] = [];
  let logsFrom = fromBlock;
  let logsError: string | undefined;
  try {
    if (!withHistory) throw new Error("history skipped");
    if (logsFrom === undefined) {
      onProgress?.("Finding the vault's deployment block");
      logsFrom = await findDeployBlock(client, vault);
    }
    const latest = await client.getBlockNumber({ cacheTime: 0 });
    onProgress?.("Reading vault history");
    const raw = await getLogsChunked(client, [vault, ...adapterAddrs], logsFrom, latest, (p) => onProgress?.(`Reading vault history ${p}%`));
    const vaultLogs = parseEventLogs({ abi: vaultV2Abi, logs: raw.filter((l: any) => l.address.toLowerCase() === vault.toLowerCase()) }) as any[];
    const adapterLogs = parseEventLogs({ abi: adapterAbi, logs: raw.filter((l: any) => l.address.toLowerCase() !== vault.toLowerCase()) }) as any[];
    for (const l of vaultLogs) {
      const a = l.args;
      switch (l.eventName) {
        case "SetIsAllocator": if (a.newIsAllocator) allocatorSet.add(a.account); else allocatorSet.delete(a.account); break;
        case "SetIsSentinel": if (a.newIsSentinel) sentinelSet.add(a.account); else sentinelSet.delete(a.account); break;
        case "IncreaseAbsoluteCap": case "IncreaseRelativeCap": case "DecreaseAbsoluteCap": case "DecreaseRelativeCap":
          idDatas.set(a.id, a.idData); break;
        case "Allocate": case "Deallocate": break;
        case "Submit": {
          const name = VAULT_SELECTORS.find((s) => s.selector === a.selector)?.name ?? a.selector;
          submitted.set(`vault:${a.data}`, { scope: "vault", target: vault, selector: a.selector, name, data: a.data, executableAt: a.executableAt, submittedBlock: l.blockNumber, txHash: l.transactionHash });
          history.push({ kind: "Submitted", scope: "vault", target: vault, name, data: a.data, block: l.blockNumber, txHash: l.transactionHash, executableAt: a.executableAt });
          break;
        }
        case "Accept": case "Revoke":
          submitted.delete(`vault:${a.data}`);
          history.push({ kind: l.eventName === "Accept" ? "Accepted" : "Declined", scope: "vault", target: vault, name: VAULT_SELECTORS.find((s) => s.selector === a.selector)?.name ?? String(a.selector), data: a.data, block: l.blockNumber, txHash: l.transactionHash });
          break;
      }
    }
    for (const l of adapterLogs) {
      const a = l.args;
      if (!["Submit", "Accept", "Revoke"].includes(l.eventName)) continue;
      const name = ADAPTER_SELECTORS.find((s) => s.selector === a.selector)?.name ?? String(a.selector);
      const key = `${l.address}:${a.data}`;
      if (l.eventName === "Submit") submitted.set(key, { scope: "adapter", target: l.address, selector: a.selector, name, data: a.data, executableAt: a.executableAt, submittedBlock: l.blockNumber, txHash: l.transactionHash });
      else submitted.delete(key);
      history.push({ kind: l.eventName === "Submit" ? "Submitted" : l.eventName === "Accept" ? "Accepted" : "Declined", scope: "adapter", target: l.address, name, data: a.data, block: l.blockNumber, txHash: l.transactionHash, executableAt: l.eventName === "Submit" ? a.executableAt : undefined });
    }
  } catch (e: any) {
    if (withHistory) logsError = e?.shortMessage || e?.message || String(e);
  }

  // Pending items from logs are confirmed against executableAt on chain.
  const pendingList = [...submitted.values()];
  const pendingCheck = await readMany(client, pendingList.map((p) => ({ address: p.target, abi: p.scope === "vault" ? vaultV2Abi : adapterAbi, functionName: "executableAt", args: [p.data] })));
  const pending = pendingList.filter((_, i) => (pendingCheck[i] ?? BigInt(0)) > BigInt(0));

  // Timestamps for the pending items and the latest timelock events.
  history.sort((x, y) => (x.block === y.block ? 0 : x.block > y.block ? -1 : 1));
  const timelockHistory = history.slice(0, 40);
  const blocks = [...new Set([...pending.map((p) => p.submittedBlock), ...timelockHistory.map((h) => h.block)].filter((b): b is bigint => b !== undefined))];
  const blockTs = new Map<bigint, number>();
  await Promise.all(blocks.map(async (b) => {
    try { blockTs.set(b, Number((await client.getBlock({ blockNumber: b })).timestamp)); } catch { /* leave unknown */ }
  }));
  for (const p of pending) if (p.submittedBlock !== undefined) p.submittedAt = blockTs.get(p.submittedBlock);
  for (const h of timelockHistory) h.ts = blockTs.get(h.block);

  const byLower = new Map<string, Address>();
  for (const a of [...allocatorSet, ...sentinelSet, ADDR.publicAllocator] as Address[]) if (!byLower.has(a.toLowerCase())) byLower.set(a.toLowerCase(), a);
  const roleCandidates = [...byLower.values()];
  const roleChecks = await readMany(client, roleCandidates.flatMap((a) => [v("isAllocator", [a]), v("isSentinel", [a])]));
  const allocators = roleCandidates.filter((_, i) => roleChecks[2 * i]);
  const sentinels = roleCandidates.filter((_, i) => roleChecks[2 * i + 1]);

  // ---- Markets known to the vault: from the Blue adapters and from cap ids ----
  const marketById = new Map<string, MarketParams>();
  for (const ad of adapters.filter((x) => x.isBlue)) {
    const len = await readMany(client, [{ address: ad.address, abi: adapterAbi, functionName: "marketIdsLength" }]);
    const ids: Hex[] = await readMany(client, Array.from({ length: Number(len[0] ?? 0) }, (_, i) => ({ address: ad.address, abi: adapterAbi, functionName: "marketIds", args: [BigInt(i)] })));
    const params = await readMany(client, ids.map((id) => ({ address: ADDR.morpho, abi: morphoAbi, functionName: "idToMarketParams", args: [id] })));
    ids.forEach((id, i) => {
      const p = params[i];
      if (p) marketById.set(id, { loanToken: p[0] ?? p.loanToken, collateralToken: p[1] ?? p.collateralToken, oracle: p[2] ?? p.oracle, irm: p[3] ?? p.irm, lltv: p[4] ?? p.lltv });
    });
  }
  const liq = decodeMarketData((liquidityData ?? "0x") as Hex);
  if (liq) marketById.set(morphoMarketId(liq), liq);
  // Always include the ids for each adapter, so empty vaults still show the adapter cap row.
  for (const ad of adapters) idDatas.set(capId(adapterIdData(ad.address)), adapterIdData(ad.address));
  for (const idData of idDatas.values()) {
    const m = decodeMarketIdData(idData);
    if (m) marketById.set(morphoMarketId(m.params), m.params);
  }
  const blueAdapter = adapters.find((a) => a.isBlue)?.address;
  if (blueAdapter) {
    for (const p of marketById.values()) {
      idDatas.set(capId(marketIdData(blueAdapter, p)), marketIdData(blueAdapter, p));
      idDatas.set(capId(collateralIdData(p.collateralToken)), collateralIdData(p.collateralToken));
    }
  }

  const tokenAddrs = [asset, ...[...marketById.values()].flatMap((p) => [p.loanToken, p.collateralToken])];
  const tokens = await readTokens(client, tokenAddrs);
  const tok = (a: Address) => tokens[a.toLowerCase()] ?? { address: a, symbol: a === zeroAddress ? "none" : "?", decimals: 18 };

  // Caps
  const idList = [...idDatas.entries()] as [Hex, Hex][];
  const capReads = await readMany(client, idList.flatMap(([id]) => [v("absoluteCap", [id]), v("relativeCap", [id]), v("allocation", [id])]));
  const caps: CapRow[] = idList.map(([id, idData], i) => {
    const m = decodeMarketIdData(idData);
    let kind: CapRow["kind"] = "other";
    let label = id.slice(0, 10);
    if (m) {
      kind = "market";
      label = `${tok(m.params.collateralToken).symbol}/${tok(m.params.loanToken).symbol} ${Number(m.params.lltv) / 1e16}% (${morphoMarketId(m.params).slice(0, 8)}…)`;
    } else {
      const t = decodeTagAddress(idData);
      if (t?.tag === "this") { kind = "adapter"; label = `All Morpho markets (adapter ${t.addr.slice(0, 6)}…)`; }
      if (t?.tag === "collateralToken") { kind = "collateral"; label = `All ${tok(t.addr).symbol}-collateral markets`; }
    }
    return { id, idData, kind, label, absoluteCap: capReads[3 * i] ?? BigInt(0), relativeCap: capReads[3 * i + 1] ?? BigInt(0), allocation: capReads[3 * i + 2] ?? BigInt(0), market: m?.params };
  });

  // Market state
  const mIds = [...marketById.keys()] as Hex[];
  const mState = await readMany(client, mIds.map((id) => ({ address: ADDR.morpho, abi: morphoAbi, functionName: "market", args: [id] })));
  const markets: MarketRow[] = [];
  for (let i = 0; i < mIds.length; i++) {
    const id = mIds[i];
    const p = marketById.get(id)!;
    const s = mState[i];
    if (!s) continue;
    const [totalSupplyAssets, totalSupplyShares, totalBorrowAssets, totalBorrowShares, lastUpdate, fee] = s as bigint[];
    const marketStruct = { totalSupplyAssets, totalSupplyShares, totalBorrowAssets, totalBorrowShares, lastUpdate, fee };
    const [rate, rat, expected] = await readMany(client, [
      { address: p.irm, abi: irmAbi, functionName: "borrowRateView", args: [p, marketStruct] },
      { address: p.irm, abi: irmAbi, functionName: "rateAtTarget", args: [id] },
      ...(blueAdapter ? [{ address: blueAdapter, abi: adapterAbi, functionName: "expectedSupplyAssets", args: [id] }] : []),
    ]);
    const util = totalSupplyAssets > BigInt(0) ? Number(totalBorrowAssets) / Number(totalSupplyAssets) : 0;
    const borrowApy = rate !== undefined ? toApy(rate) : NaN;
    markets.push({
      id,
      params: p,
      loan: tok(p.loanToken),
      collateral: tok(p.collateralToken),
      totalSupplyAssets,
      totalBorrowAssets,
      fee,
      utilization: util,
      borrowApy,
      supplyApy: borrowApy * util * (1 - Number(fee) / 1e18),
      rateAtTargetApr: rat !== undefined ? (Number(rat) / 1e18) * SECONDS_PER_YEAR : NaN,
      vaultSupply: expected ?? BigInt(0),
      capIdData: blueAdapter ? marketIdData(blueAdapter, p) : "0x",
    });
  }

  const paMarkets = blueAdapter ? markets : [];
  const pa = await readMany(client, [
    { address: ADDR.publicAllocator, abi: publicAllocatorAbi, functionName: "vaultData", args: [vault] },
    { address: ADDR.publicAllocator, abi: publicAllocatorAbi, functionName: "isActiveAdapter", args: [vault, blueAdapter ?? zeroAddress] },
    ...paMarkets.flatMap((m) => {
      const id = capId(m.capIdData);
      return [
        { address: ADDR.publicAllocator, abi: publicAllocatorAbi, functionName: "absoluteCap", args: [vault, id] },
        { address: ADDR.publicAllocator, abi: publicAllocatorAbi, functionName: "canPullFromMarket", args: [vault, id] },
      ];
    }),
  ]);
  const paByMarket: Record<string, { cap: bigint; canPull: boolean }> = {};
  paMarkets.forEach((m, i) => { paByMarket[m.id] = { cap: pa[2 + 2 * i] ?? BigInt(0), canPull: Boolean(pa[3 + 2 * i]) }; });
  const assetInfo = tok(asset);
  const idleRes = await readMany(client, [{ address: asset, abi: erc20Abi, functionName: "balanceOf", args: [vault] }]);

  return {
    vault,
    name: name ?? "",
    symbol: symbol ?? "",
    asset: assetInfo,
    owner,
    curator,
    totalAssets: totalAssets ?? BigInt(0),
    totalSupply: totalSupply ?? BigInt(0),
    sharePrice: sharePrice ?? BigInt(0),
    performanceFee: performanceFee ?? BigInt(0),
    performanceFeeRecipient,
    managementFee: managementFee ?? BigInt(0),
    managementFeeRecipient,
    maxRate: maxRate ?? BigInt(0),
    adapterRegistry,
    liquidityAdapter,
    liquidityData: liquidityData ?? "0x",
    gates: { receiveShares: rsg, sendShares: ssg, receiveAssets: rag, sendAssets: sag },
    adapters,
    timelocks,
    allocators,
    sentinels,
    caps,
    markets,
    pending,
    timelockHistory,
    publicAllocator: {
      canPullFromIdle: Boolean(pa[0]?.[0]),
      penalty: pa[0]?.[1] ?? BigInt(0),
      isAllocator: allocators.some((a) => a.toLowerCase() === ADDR.publicAllocator.toLowerCase()),
      adapterActive: Boolean(pa[1]),
      markets: paByMarket,
    },
    idle: idleRes[0] ?? BigInt(0),
    logsFrom,
    logsError,
  };
}

/** Reads a Morpho Blue market by id (used by the deploy/markets tab). */
export async function readMarketParams(client: PublicClient, id: Hex): Promise<MarketParams | undefined> {
  const [p] = await readMany(client, [{ address: ADDR.morpho, abi: morphoAbi, functionName: "idToMarketParams", args: [id] }]);
  if (!p || p[0] === zeroAddress) return undefined;
  return { loanToken: p[0], collateralToken: p[1], oracle: p[2], irm: p[3], lltv: p[4] };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
