"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SearchBox } from "@/components/spine/bits";
import { Empty, fa, Stats, tok, usd } from "@/components/spine/kit";
import { Net, TokenIcon, useNow, useVaults } from "@/monad/app";
import { minOf, roomFor, span } from "@/monad/core";

export default function Borrow() {
  const router = useRouter();
  const now = useNow();
  const { data, isPending } = useVaults();
  const [q, setQ] = useState("");
  const vaults = data?.vaults ?? [];
  const all = vaults.flatMap((v) => v.markets.filter((m) => m.maturity > now && m.offers.some((o) => o.limit > BigInt(0))).map((m) => {
    const open = m.offers.filter((o) => roomFor(o, now) > BigInt(0));
    const free = minOf(open.reduce((s, o) => s + roomFor(o, now), BigInt(0)), v.available);
    return { v, m, free, rate: open[0]?.rate, value: tok(free, v.asset.decimals) * (v.debtFeed.price ?? 0) };
  }));
  const rows = all.filter(({ v, m }) => `${v.name} ${v.asset.symbol} ${m.collateral.token.symbol} ${m.collateral.token.name}`.toLowerCase().includes(q.trim().toLowerCase()));
  const low = all.filter((x) => x.rate).sort((a, b) => a.rate! - b.rate!)[0];
  return (
    <section className="page wrap">
      <div className="ph"><div><h1>Borrow markets</h1><p>Borrow at a fixed rate until maturity.</p></div><Net /></div>
      <div className="card">
        <Stats items={[["Total supplied", usd(vaults.reduce((s, v) => s + tok(v.totalAssets, v.asset.decimals) * (v.debtFeed.price ?? 0), 0)), "Across active vaults"], ["Borrow liquidity", usd(all.reduce((s, x) => s + x.value, 0)), `${all.length} fixed-rate market${all.length === 1 ? "" : "s"}`], ["Lowest rate", low ? `${low.rate! / 100}%` : "--", low ? low.m.collateral.token.symbol : "No active rate", "v"], ["Collateral types", new Set(all.map((x) => x.m.collateral.token.address)).size, "Across active markets"]]} />
        <div className="tbar"><SearchBox value={q} onChange={setQ} placeholder="Search asset or collateral" label="Search markets" /></div>
        <div className="scroll"><table className="tb stack la"><thead><tr>{["Debt market", "Collateral", "Maturity", "Max LTV", "Vault supply", "Available", "Fixed rate"].map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>
          {rows.map(({ v, m, free, rate }) => {
            const href = `/monad/borrow/${v.address}/${m.key}`;
            return <tr key={href} className="lnk" onClick={() => router.push(href)}>
              <td data-l="Debt market"><Link className="asset" href={href} onClick={(e) => e.stopPropagation()}><TokenIcon t={v.asset} /><div>{v.asset.symbol}<small>{v.name}</small></div></Link></td>
              <td data-l="Collateral"><span className="asset"><TokenIcon t={m.collateral.token} z={28} />{m.collateral.token.symbol}</span></td>
              <td data-l="Maturity">{new Date(m.maturity * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}<br /><small className="mute">in {span(m.maturity - now)}</small></td>
              <td data-l="Max LTV">{m.collateral.ltv / 100}%</td><td data-l="Vault supply">{fa(v.totalAssets, v.asset.decimals, v.asset.symbol)}</td><td data-l="Available">{fa(free, v.asset.decimals, v.asset.symbol)}</td><td data-l="Fixed rate" className="green">{rate ? `${rate / 100}%` : "Full"}</td>
            </tr>;
          })}
        </tbody></table>{!rows.length && <Empty><b>{isPending ? "Loading markets…" : "No open borrow markets."}</b></Empty>}</div>
      </div>
    </section>
  );
}
