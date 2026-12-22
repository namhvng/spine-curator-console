"use client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Address } from "viem";
import { SearchBox } from "@/components/spine/bits";
import { Empty, fa, pct, Stats, tok, usd } from "@/components/spine/kit";
import { Addr, indexer, Net, TokenIcon, useClient, useNow, useVaults, VaultTabs } from "@/monad/app";
import { health, readAccount } from "@/monad/core";

export default function Liquidation() {
  const client = useClient();
  const now = useNow();
  const { data, isPending } = useVaults(true);
  const [q, setQ] = useState("");
  const vaults = data?.vaults.filter((v) => v.totalDebt > BigInt(0)) ?? [];
  const loans = useQuery({
    queryKey: ["liq", vaults.map((v) => v.address + v.readAt).join()], enabled: Boolean(data), placeholderData: (p) => p,
    queryFn: async () => (await Promise.all(vaults.map(async (v) => {
      const { borroweds } = await indexer<{ borroweds: { user: Address }[] }>("borrows", v.controller);
      const users = [...new Set(borroweds.map((b) => b.user.toLowerCase()))] as Address[];
      return (await Promise.all(users.map((u) => readAccount(client, v, u)))).flatMap((a) => v.collaterals.map((c) => ({ v, a, c, ps: a.positions.filter((p) => p.collateral.toLowerCase() === c.token.address.toLowerCase()) })).filter((x) => x.ps.length));
    }))).flat(),
  });
  const rows = (loans.data ?? []).map((x) => {
    const h = health(x.v, x.a, x.c, now);
    const grace = (m: number) => x.v.markets.find((k) => k.maturity === m && k.collateral === x.c)?.offers[0]?.grace ?? 0;
    const late = x.ps.some((p) => now > p.maturity + grace(p.maturity)), due = x.ps.some((p) => now > p.maturity);
    const s = h.ltv * 10000 > x.c.lltv ? ["Can be liquidated", "r", 4] : late ? ["Past grace period", "r", 3] : h.ltv * 10000 > x.c.softLltv ? ["Soft stage", "a", 2] : due ? ["In grace period", "a", 1] : ["Healthy", "g", 0];
    return { ...x, h, s: s as [string, string, number] };
  }).filter((x) => `${x.a.address} ${x.c.token.symbol} ${x.v.name}`.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => b.s[2] - a.s[2] || b.h.ltv - a.h.ltv);
  return (
    <section className="page wrap">
      <div className="ph"><div><h1>Liquidation</h1><p>Every open loan, closest to liquidation first.</p></div><Net /></div>
      <VaultTabs />
      <div className="card">
        <Stats items={[["Open loans", rows.length], ["Debt", usd(rows.reduce((s, x) => s + x.h.debtUsd, 0))], ["Collateral", usd(rows.reduce((s, x) => s + x.h.collUsd, 0))], ["Need attention", rows.filter((x) => x.s[2] > 0).length]]} />
        <div className="tbar"><SearchBox value={q} onChange={setQ} placeholder="Search wallet or collateral" label="Search loans" /></div>
        <div className="scroll"><table className="tb stack la"><thead><tr>{["Borrower", "Vault", "Collateral", "Debt today", "LTV / limit", "State"].map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>
          {rows.map((x, i) => <tr key={i}><td><Addr a={x.a.address} /></td><td data-l="Vault">{x.v.name}</td><td data-l="Collateral"><span className="asset"><TokenIcon t={x.c.token} z={24} />{fa(x.h.coll, x.c.token.decimals, x.c.token.symbol)}</span></td><td data-l="Debt today">{fa(x.h.debt, x.v.asset.decimals, x.v.asset.symbol)}<br /><small className="mute">{usd(tok(x.h.debt, x.v.asset.decimals) * (x.v.debtFeed.price ?? 0))}</small></td><td data-l="LTV">{pct(x.h.ltv, 1)} / {x.c.lltv / 100}%</td><td data-l="State"><span className={`tag ${x.s[1]}`}>{x.s[0]}</span></td></tr>)}
        </tbody></table>{!rows.length && <Empty><b>{isPending || loans.isLoading ? "Loading loans…" : loans.error ? "Spine's indexer did not answer, so borrowers cannot be listed." : "No open loans."}</b></Empty>}</div>
      </div>
    </section>
  );
}
