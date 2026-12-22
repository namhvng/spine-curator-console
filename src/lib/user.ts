import type { Address, Hex, PublicClient } from "viem";
import { encodeFunctionData, zeroAddress } from "viem";
import { morphoAbi } from "./abis/morphoAbi";
import { irmAbi } from "./abis/irmAbi";
import { erc20Abi, oracleAbi } from "./abis/erc20Abi";
import { vaultV2Abi } from "./abis/vaultV2Abi";
import { ADDR } from "./config";
import { readMany, readTokens, type TokenInfo, type VaultSnapshot } from "./reader";
import { capId, collateralIdData, decodeMarketData, marketData, morphoMarketId, type MarketParams } from "./ids";

const SECONDS_PER_YEAR = 31_536_000;
const toApy = (r: bigint) => Math.expm1((Number(r) / 1e18) * SECONDS_PER_YEAR);
const WAD = BigInt(10) ** BigInt(18);
export const ORACLE_SCALE = BigInt(10) ** BigInt(36);
const VIRTUAL_SHARES = BigInt(10) ** BigInt(6);
const VIRTUAL_ASSETS = BigInt(1);

/** Morpho's SharesMathLib.toAssetsUp. */
export function toAssetsUp(shares: bigint, totalAssets: bigint, totalShares: bigint): bigint {
  const num = shares * (totalAssets + VIRTUAL_ASSETS);
  const den = totalShares + VIRTUAL_SHARES;
  return (num + den - BigInt(1)) / den;
}

export type MarketDetail = {
  id: Hex;
  params: MarketParams;
  loan: TokenInfo;
  collateral: TokenInfo;
  totalSupplyAssets: bigint;
  totalSupplyShares: bigint;
  totalBorrowAssets: bigint;
  totalBorrowShares: bigint;
  fee: bigint;
  utilization: number;
  borrowApy: number;
  supplyApy: number;
  rateAtTargetApr: number;
  oraclePrice?: bigint;
  /** collateral price in loan-token units, as a plain number */
  price?: number;
  liquidity: bigint;
};

export async function readMarketDetail(client: PublicClient, id: Hex): Promise<MarketDetail | undefined> {
  const [p, s] = await readMany(client, [
    { address: ADDR.morpho, abi: morphoAbi, functionName: "idToMarketParams", args: [id] },
    { address: ADDR.morpho, abi: morphoAbi, functionName: "market", args: [id] },
  ]);
  if (!p || p[0] === zeroAddress) return undefined;
  const params: MarketParams = { loanToken: p[0], collateralToken: p[1], oracle: p[2], irm: p[3], lltv: p[4] };
  const [totalSupplyAssets, totalSupplyShares, totalBorrowAssets, totalBorrowShares, lastUpdate, fee] = s as bigint[];
  const market = { totalSupplyAssets, totalSupplyShares, totalBorrowAssets, totalBorrowShares, lastUpdate, fee };
  const [rate, rat, price] = await readMany(client, [
    { address: params.irm, abi: irmAbi, functionName: "borrowRateView", args: [params, market] },
    { address: params.irm, abi: irmAbi, functionName: "rateAtTarget", args: [id] },
    { address: params.oracle, abi: oracleAbi, functionName: "price" },
  ]);
  const toks = await readTokens(client, [params.loanToken, params.collateralToken]);
  const loan = toks[params.loanToken.toLowerCase()];
  const collateral = toks[params.collateralToken.toLowerCase()];
  const utilization = totalSupplyAssets > BigInt(0) ? Number(totalBorrowAssets) / Number(totalSupplyAssets) : 0;
  const borrowApy = rate !== undefined ? toApy(rate) : NaN;
  return {
    id,
    params,
    loan,
    collateral,
    totalSupplyAssets,
    totalSupplyShares,
    totalBorrowAssets,
    totalBorrowShares,
    fee,
    utilization,
    borrowApy,
    supplyApy: borrowApy * utilization * (1 - Number(fee) / 1e18),
    rateAtTargetApr: rat !== undefined ? (Number(rat) / 1e18) * SECONDS_PER_YEAR : NaN,
    oraclePrice: price,
    price: price !== undefined ? (Number(price) / 1e36) * 10 ** (collateral.decimals - loan.decimals) : undefined,
    liquidity: totalSupplyAssets - totalBorrowAssets,
  };
}

export type BorrowPosition = {
  collateral: bigint;
  borrowAssets: bigint;
  borrowShares: bigint;
  collateralBalance: bigint;
  loanBalance: bigint;
  collateralAllowance: bigint;
  loanAllowance: bigint;
};

export async function readBorrowPosition(client: PublicClient, m: MarketDetail, user: Address): Promise<BorrowPosition> {
  const [pos, cb, lb, ca, la] = await readMany(client, [
    { address: ADDR.morpho, abi: morphoAbi, functionName: "position", args: [m.id, user] },
    { address: m.params.collateralToken, abi: erc20Abi, functionName: "balanceOf", args: [user] },
    { address: m.params.loanToken, abi: erc20Abi, functionName: "balanceOf", args: [user] },
    { address: m.params.collateralToken, abi: erc20Abi, functionName: "allowance", args: [user, ADDR.morpho] },
    { address: m.params.loanToken, abi: erc20Abi, functionName: "allowance", args: [user, ADDR.morpho] },
  ]);
  const borrowShares = (pos?.[1] ?? BigInt(0)) as bigint;
  return {
    collateral: (pos?.[2] ?? BigInt(0)) as bigint,
    borrowShares,
    borrowAssets: toAssetsUp(borrowShares, m.totalBorrowAssets, m.totalBorrowShares),
    collateralBalance: cb ?? BigInt(0),
    loanBalance: lb ?? BigInt(0),
    collateralAllowance: ca ?? BigInt(0),
    loanAllowance: la ?? BigInt(0),
  };
}

/** Max debt for a collateral amount: collateral * price / 1e36 * lltv. */
export function maxBorrow(collateral: bigint, oraclePrice: bigint | undefined, lltv: bigint): bigint {
  if (!oraclePrice) return BigInt(0);
  return (((collateral * oraclePrice) / ORACLE_SCALE) * lltv) / WAD;
}
export function ltvOf(collateral: bigint, debt: bigint, oraclePrice: bigint | undefined): number {
  if (!oraclePrice || collateral === BigInt(0)) return debt > BigInt(0) ? Infinity : 0;
  const value = (collateral * oraclePrice) / ORACLE_SCALE;
  return value === BigInt(0) ? Infinity : Number(debt) / Number(value);
}

export type VaultUser = { shares: bigint; assets: bigint; walletBalance: bigint; allowance: bigint };

export async function readVaultUser(client: PublicClient, snap: VaultSnapshot, user: Address): Promise<VaultUser> {
  const [shares, bal, allow] = await readMany(client, [
    { address: snap.vault, abi: vaultV2Abi, functionName: "balanceOf", args: [user] },
    { address: snap.asset.address, abi: erc20Abi, functionName: "balanceOf", args: [user] },
    { address: snap.asset.address, abi: erc20Abi, functionName: "allowance", args: [user, snap.vault] },
  ]);
  const [assets] = await readMany(client, [{ address: snap.vault, abi: vaultV2Abi, functionName: "previewRedeem", args: [shares ?? BigInt(0)] }]);
  return { shares: shares ?? BigInt(0), assets: assets ?? BigInt(0), walletBalance: bal ?? BigInt(0), allowance: allow ?? BigInt(0) };
}

/** What a withdrawal can draw on right now: idle assets plus what the liquidity market can return. */
export function vaultLiquidity(snap: VaultSnapshot): bigint {
  const lp = decodeMarketData(snap.liquidityData);
  const m = lp ? snap.markets.find((x) => x.id === morphoMarketId(lp)) : undefined;
  if (!m) return snap.idle;
  const free = m.totalSupplyAssets - m.totalBorrowAssets;
  return snap.idle + (m.vaultSupply < free ? m.vaultSupply : free);
}

/** Room left under the caps of the liquidity market (undefined = no liquidity market, deposits stay idle). */
export function depositCapacity(snap: VaultSnapshot): bigint | undefined {
  const lp = decodeMarketData(snap.liquidityData);
  if (!lp) return undefined;
  if (!snap.adapters.find((a) => a.address.toLowerCase() === snap.liquidityAdapter.toLowerCase())?.isBlue) return undefined;
  const collId = capId(collateralIdData(lp.collateralToken));
  const mId = morphoMarketId(lp);
  const rows = snap.caps.filter((c) => c.kind === "adapter" || c.id === collId || (c.kind === "market" && c.market && morphoMarketId(c.market) === mId));
  if (rows.length < 3) return BigInt(0);
  const WADn = BigInt(10) ** BigInt(18);
  return rows.reduce((min, c) => {
    let room = c.absoluteCap > c.allocation ? c.absoluteCap - c.allocation : BigInt(0);
    if (c.relativeCap < WADn) {
      const relMax = (c.relativeCap * snap.totalAssets) / WADn;
      const relRoom = relMax > c.allocation ? relMax - c.allocation : BigInt(0);
      if (relRoom < room) room = relRoom;
    }
    return room < min ? room : min;
  }, BigInt(2) ** BigInt(255));
}

export function vaultApy(snap: VaultSnapshot): { gross: number; net: number } {
  if (snap.totalAssets === BigInt(0)) return { gross: 0, net: 0 };
  const w = snap.markets.reduce((s, m) => s + Number(m.vaultSupply) * m.supplyApy, 0);
  const gross = w / Number(snap.totalAssets);
  return { gross, net: gross * (1 - Number(snap.performanceFee) / 1e18) };
}

/** AdaptiveCurveIrm borrow APR at a utilization, from the rate at target (target 90%, 4x steepness). */
export function curveApr(u: number, rateAtTarget: number) {
  const target = 0.9;
  const err = u > target ? (u - target) / (1 - target) : (u - target) / target;
  const k = err < 0 ? 1 - 1 / 4 : 4 - 1;
  return (k * err + 1) * rateAtTarget;
}

/** Shares minted for a deposit (Vault V2 uses virtual shares of 10^(18 - asset decimals)). */
export function previewShares(snap: VaultSnapshot, assets: bigint): bigint {
  const dec = snap.asset.decimals;
  const virtualShares = BigInt(10) ** BigInt(Math.max(0, 18 - dec));
  return (assets * (snap.totalSupply + virtualShares)) / (snap.totalAssets + BigInt(1));
}

/** Morpho's liquidation incentive factor for an LLTV (1.0 = none). */
export function lif(lltv: bigint): number {
  const l = Number(lltv) / 1e18;
  return Math.min(1.15, 1 / (0.3 * l + 0.7));
}

/** Spine's front-end borrow limit: 5 points under LLTV, so a new position is not liquidatable at once. */
export const MAX_LTV_GAP = 0.05;
export const maxLtv = (lltv: bigint) => Math.max(0, Number(lltv) / 1e18 - MAX_LTV_GAP);

/**
 * Force-withdraw (Vault V2 forceDeallocate): when a withdrawal is larger than what the vault can pay from idle cash and
 * its liquidity market, a depositor can pull the rest out of the vault's other markets themselves. The vault charges a
 * penalty on the amount pulled (set per adapter by the curator, max 2%), taken from the depositor's shares and left in
 * the vault for the remaining depositors. Only unborrowed liquidity can be pulled.
 */
export type ForcePlan = {
  normal: bigint; // what a plain withdraw can pay now
  extra: bigint; // what force-withdraw could add from other markets
  penaltyWad: bigint;
  pulls: { market: VaultSnapshot["markets"][number]; amount: bigint }[];
  fee: bigint; // penalty on this plan, in assets
  max: bigint; // largest amount withdrawable with force-withdraw, after the fee
  adapter?: Address;
};
export function forcePlan(snap: VaultSnapshot, amount: bigint, held: bigint): ForcePlan {
  const ZERO = BigInt(0);
  const WAD = BigInt(10) ** BigInt(18);
  const normal = vaultLiquidity(snap);
  const blue = snap.adapters.find((a) => a.isBlue);
  const lp = decodeMarketData(snap.liquidityData);
  const liqId = lp ? morphoMarketId(lp) : undefined;
  const penaltyWad = blue?.forceDeallocatePenalty ?? ZERO;
  const sources = snap.markets
    .filter((m) => m.id !== liqId)
    .map((m) => {
      const free = m.totalSupplyAssets > m.totalBorrowAssets ? m.totalSupplyAssets - m.totalBorrowAssets : ZERO;
      return { market: m, can: m.vaultSupply < free ? m.vaultSupply : free };
    })
    .filter((s) => s.can > ZERO)
    .sort((a, b) => (a.can > b.can ? -1 : 1));
  const extra = sources.reduce((s, x) => s + x.can, ZERO);
  const feeOn = (x: bigint) => (x * penaltyWad + WAD - BigInt(1)) / WAD;
  // Largest x with x <= normal + extra and x + fee(x - normal) <= held (one unit of slack per pull for rounding).
  let max = held < normal ? held : normal;
  if (held > normal && extra > ZERO) {
    const byShares = ((held + (normal * penaltyWad) / WAD) * WAD) / (WAD + penaltyWad) - BigInt(sources.length);
    const cap = normal + extra;
    max = byShares < cap ? byShares : cap;
    if (max < normal) max = held < normal ? held : normal;
  }
  const pulls: ForcePlan["pulls"] = [];
  let need = amount > normal ? amount - normal : ZERO;
  for (const s of sources) {
    if (need <= ZERO) break;
    const take = s.can < need ? s.can : need;
    pulls.push({ market: s.market, amount: take });
    need -= take;
  }
  const fee = pulls.reduce((s, p) => s + feeOn(p.amount), ZERO);
  return { normal, extra, penaltyWad, pulls, fee, max, adapter: blue?.address };
}

/** One vault transaction (vault.multicall) that force-deallocates the plan's pulls into the vault, then withdraws `amount` to `receiver`. */
export function forceWithdrawTx(snap: VaultSnapshot, plan: ForcePlan, amount: bigint, owner: Address, receiver: Address = owner): { to: Address; data: Hex } {
  if (!plan.adapter) throw new Error("This vault has no Morpho market adapter");
  const calls = [
    ...plan.pulls.map((p) => encodeFunctionData({ abi: vaultV2Abi, functionName: "forceDeallocate", args: [plan.adapter!, marketData(p.market.params), p.amount, owner] })),
    encodeFunctionData({ abi: vaultV2Abi, functionName: "withdraw", args: [amount, receiver, owner] }),
  ];
  return { to: snap.vault, data: encodeFunctionData({ abi: vaultV2Abi, functionName: "multicall", args: [calls] }) };
}
