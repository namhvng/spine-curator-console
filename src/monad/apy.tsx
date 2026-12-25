"use client";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Address } from "viem";
import { nf } from "@/components/spine/kit";
import { fetchJson, useClient } from "./app";
import { AAVE, aavePoolAbi, eulerAbi, eulerYield, many, type MorphoVault, type Vault } from "./core";

/** `runs`: each campaign as [start, end, dollars a day]. */
export type Rewards = Record<string, { apr: number; tvl: number; runs: [number, number, number][]; tokens: string[] }>;
export type NetApy = { total: number; gross: number; fees: number; net: number; rewards?: number; tokens: string };

/** What each vault earns a year right now, in percent: loans and destinations by size, less the vault's fees, plus reward tokens. */
export function useNetApy(vaults: Vault[]) {
  const client = useClient();
  const assets = [...new Set(vaults.map((v) => v.asset.address.toLowerCase()))].sort();
  const subs = [...new Set(vaults.flatMap((v) => v.subVaults.map((s) => s.address.toLowerCase())))].sort();
  const own = useQuery({
    queryKey: ["sub-rates", assets.join(), subs.join()], retry: 5, retryDelay: (n) => 1000 * (n + 1), enabled: subs.length > 0, staleTime: 60_000, refetchInterval: 300_000, placeholderData: (p) => p,
    queryFn: async () => {
      const aave = AAVE.markets.filter((m) => assets.includes(m.asset.toLowerCase()));
      const [morpho, pools] = await Promise.all([
        Promise.all(assets.map((a) => fetchJson<{ vaults: MorphoVault[] }>(`/monad/api/morpho?asset=${a}`))),
        many(client, aave.map((m) => ({ address: AAVE.pool, abi: aavePoolAbi, functionName: "getReserveData", args: [m.asset] }))),
      ]);
      // A refused read must fail, so it is tried again instead of leaving the total blank.
      if (pools.some((x) => !x)) throw new Error("Could not read Aave");
      const known = Object.fromEntries([
        ...morpho.flatMap((r) => r.vaults).flatMap((m) => (m.apy === null ? [] : [[m.address.toLowerCase(), m.apy * 100]])),
        ...aave.flatMap((m, i) => (pools[i] ? [[m.address.toLowerCase(), Math.expm1(Number(pools[i].currentLiquidityRate) / 1e27) * 100]] : [])),
      ]) as Record<string, number>;
      // Anything left may be an Euler pool, which reports its own rate. Other contracts refuse these calls and stay unknown.
      const rest = subs.filter((a) => known[a] === undefined) as Address[], F = ["interestRate", "interestFee", "totalBorrows", "totalAssets"];
      const read = await many(client, rest.flatMap((address) => F.map((functionName) => ({ address, abi: eulerAbi, functionName }))));
      rest.forEach((a, i) => { const y = eulerYield(read.slice(i * 4, i * 4 + 4)); if (y !== undefined) known[a] = y * 100; });
      return known;
    },
  });
  const extra = useQuery({
    queryKey: ["merkl", subs.join()], enabled: subs.length > 0, staleTime: 300_000, placeholderData: (p) => p,
    queryFn: async () => (await fetchJson<{ rewards: Rewards }>(`/monad/api/merkl?vaults=${subs.join()}`)).rewards,
  });
  const loading = subs.length > 0 && own.isPending;
  const of = (v: Vault): NetApy | undefined => {
    const all = Number(v.totalAssets), active = v.subVaults.filter((s) => s.active), weights = active.reduce((t, s) => t + s.weight, 0);
    // An empty vault shows what the first deposit would earn. Money sitting idle earns nothing.
    const parts = all ? v.subVaults.filter((s) => s.assets > BigInt(0)).map((s) => ({ a: s.address.toLowerCase(), f: Number(s.assets) / all })) : active.map((s) => ({ a: s.address.toLowerCase(), f: weights ? s.weight / weights : 0 }));
    // Unlent money is always routed when there is somewhere to send it, so no amounts means they were not read.
    if (all && !parts.length && weights && v.available > BigInt(0)) return undefined;
    // One unknown destination would make the total wrong, so show nothing instead.
    if (parts.some((p) => own.data?.[p.a] === undefined)) return undefined;
    const loans = v.markets.flatMap((m) => m.offers), lent = loans.reduce((t, o) => t + Number(o.borrowed), 0);
    const loanRate = lent ? loans.reduce((t, o) => t + Number(o.borrowed) * o.rate, 0) / lent / 100 : 0;
    const gross = parts.reduce((t, p) => t + p.f * own.data![p.a], 0) + (all ? (Number(v.totalDebt) / all) * loanRate : 0);
    const mgt = v.mgtFee.bps / 100, fees = mgt + (Math.max(0, gross - mgt) * v.perfFee.bps) / 10_000;
    const rewards = extra.data ? parts.reduce((t, p) => t + p.f * (extra.data[p.a]?.apr ?? 0), 0) : subs.length ? undefined : 0;
    const tokens = [...new Set(parts.flatMap((p) => extra.data?.[p.a]?.tokens ?? []))].join(", ") || "WMON";
    return { gross, fees, net: gross - fees, rewards, tokens, total: gross - fees + (rewards ?? 0) };
  };
  return { of, loading, rates: own.data, rewards: extra.data, settled: !loading && !extra.isPending };
}

const p = (x: number) => `${nf(x)}%`;
export const ApyRows = ({ a }: { a: NetApy }) => (
        <>
          <span>Yield before fees<i>{p(a.gross)}</i></span>
          <span>Vault fees<i>{a.fees ? `−${p(a.fees)}` : p(0)}</i></span>
          <span className="ln">Net yield<i>{p(a.net)}</i></span>
          <span>{a.tokens} rewards<i>{a.rewards === undefined ? "Not loaded" : `+${p(a.rewards)}`}</i></span>
          <span className="ln all">Net APY<i>{p(a.total)}</i></span>
        </>
);

/** The total, rewards included, with the parts in a card on hover, focus or tap. */
export function ApyValue({ a, loading }: { a?: NetApy; loading?: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number; up: boolean }>();
  if (!a) return <>{loading ? "…" : "--"}</>;
  const show = (e: { currentTarget: HTMLElement }) => {
    const r = e.currentTarget.getBoundingClientRect(), up = r.top > 200;
    setAt({ x: Math.min(Math.max(r.left + r.width / 2, 138), window.innerWidth - 138), y: up ? r.top - 8 : r.bottom + 8, up });
  };
  const text = `Net APY ${p(a.total)}: yield ${p(a.gross)}, fees ${p(a.fees)}, ${a.tokens} rewards ${a.rewards === undefined ? "not loaded" : p(a.rewards)}`;
  return (
    <span className="apy" tabIndex={0} role="img" aria-label={text} onMouseEnter={show} onMouseLeave={() => setAt(undefined)} onFocus={show} onBlur={() => setAt(undefined)} onClick={(e) => { e.stopPropagation(); show(e); }}>
      <span className="n">{p(a.total)}</span>
      {at && createPortal(
        <div className="apy-tip" style={{ left: at.x, top: at.y, transform: `translate(-50%,${at.up ? "-100%" : "0"})` }}>
          <ApyRows a={a} />
        </div>, document.body)}
    </span>
  );
}
