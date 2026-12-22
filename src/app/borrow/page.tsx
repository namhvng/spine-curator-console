"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { isHex } from "viem";
import { ONLY_LISTED, useMarkets } from "@/lib/useLending";
import { useStore } from "@/lib/store";
import { maxLtv } from "@/lib/user";
import type { MarketDetail } from "@/lib/user";
import { Empty, fa, Ic, isStable, lp, NetBox, nf, pct, Stats, tok, usd } from "@/components/spine/kit";
import { SearchBox } from "@/components/spine/bits";

const name = (m: MarketDetail) => `${m.collateral.symbol} / ${m.loan.symbol}`;

export default function BorrowPage() {
  const router = useRouter();
  const { markets, loading } = useMarkets();
  const addUserMarket = useStore((s) => s.addUserMarket);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState("");
  const qs = q.toLowerCase();
  const rows = markets.filter((m) => !qs || `${m.collateral.symbol} ${m.loan.symbol}`.toLowerCase().includes(qs));
  const stable = markets.filter((m) => isStable(m.loan.symbol));
  const sum = (f: (m: MarketDetail) => bigint) => stable.reduce((s, m) => s + tok(f(m), m.loan.decimals), 0);
  const low = [...markets].filter((m) => m.totalSupplyAssets > BigInt(0)).sort((a, b) => a.borrowApy - b.borrowApy)[0];
  const okId = (s: string) => isHex(s.trim()) && s.trim().length === 66;
  const go = () => {
    const id = open.trim() as `0x${string}`;
    if (!okId(id)) return;
    addUserMarket(id);
    router.push(`/market/${id}`);
  };
  const $ = (m: MarketDetail, x: bigint) => (isStable(m.loan.symbol) ? usd(tok(x, m.loan.decimals)) : "");

  return (
    <section className="page wrap">
      <div className="ph">
        <div>
          <h1>
            Borrow markets <span className="badge">{markets.length} markets</span>
          </h1>
          <p>Compare isolated borrowing markets by collateral, LLTV, and available liquidity.</p>
        </div>
        <NetBox />
      </div>
      <div className="card">
        <Stats
          items={[
            ["Total supplied", usd(sum((m) => m.totalSupplyAssets)), "Across all markets"],
            ["Borrow liquidity", usd(sum((m) => m.liquidity)), `${markets.length} variable-rate markets`],
            ["Lowest rate", low ? pct(low.borrowApy) : "--", low ? name(low) : "No supplied market", "v"],
            ["Collateral types", new Set(markets.map((m) => m.collateral.address.toLowerCase())).size, "Across all markets"],
          ]}
        />
        <div className="tbar">
          <SearchBox value={q} onChange={setQ} placeholder="Search asset or collateral" label="Search markets" />
          <span className="pager">
            Showing {rows.length} <i>‹ Previous</i> 1 / 1 <i>Next ›</i>
          </span>
        </div>
        <div className="scroll">
          <table className="tb stack la">
            <thead>
              <tr>{["Debt asset", "Collateral", "Max LTV", "LLTV", "Max multiplier", "Total supply", "Available", "Borrow APY"].map((h) => <th key={h}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((m) => {
                const href = `/market/${m.id}`;
                const mx = maxLtv(m.params.lltv);
                return (
                  <tr key={m.id} className="lnk" onClick={() => router.push(href)}>
                    <td data-l="Debt asset">
                      <Link className="asset" href={href} onClick={(e) => e.stopPropagation()}>
                        <Ic s={m.loan.symbol} />
                        <div>
                          {m.loan.symbol}
                          <small>against {m.collateral.symbol}</small>
                        </div>
                      </Link>
                    </td>
                    <td data-l="Collateral">
                      <div className="asset">
                        <Ic s={m.collateral.symbol} z={24} />
                        {m.collateral.symbol}
                      </div>
                    </td>
                    <td data-l="Max LTV">{lp(mx)}</td>
                    <td data-l="LLTV">{lp(Number(m.params.lltv) / 1e18)}</td>
                    <td data-l="Max multiplier">{nf(1 / (1 - mx), 2)}×</td>
                    <td data-l="Total supply">
                      {fa(m.totalSupplyAssets, m.loan.decimals, m.loan.symbol)}
                      <br />
                      <small className="mute">{$(m, m.totalSupplyAssets)}</small>
                    </td>
                    <td data-l="Available">
                      {fa(m.liquidity, m.loan.decimals, m.loan.symbol)}
                      <br />
                      <small className="mute">{$(m, m.liquidity)}</small>
                    </td>
                    <td data-l="Borrow APY" className="vio">{pct(m.borrowApy)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && (
            <Empty>
              <b>{loading ? "Loading markets…" : "No borrow markets found."}</b>
              {loading ? "" : "Markets appear here once a listed vault lends to them, or open one by its Morpho ID below."}
            </Empty>
          )}
        </div>
        {!ONLY_LISTED && (
        <div className="open-by">
          <input value={open} onChange={(e) => setOpen(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} placeholder="Open a market by Morpho ID 0x…" spellCheck={false} aria-label="Market ID" />
          <button className="sbtn" disabled={!okId(open)} onClick={go}>
            Open market
          </button>
        </div>
        )}
      </div>
    </section>
  );
}
