"use client";
import { useState } from "react";
import { SearchBox } from "@/components/spine/bits";
import { Stats, usd } from "@/components/spine/kit";
import { Net, useVaults, VaultTabs } from "@/monad/app";
import { LoanTable, useLoans } from "@/monad/extra";

export default function Liquidation() {
  const { data } = useVaults(true);
  const [q, setQ] = useState("");
  const loans = useLoans(data?.vaults);
  const rows = loans.rows.filter((x) => `${x.a.address} ${x.c.token.symbol} ${x.v.name}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <section className="page wrap">
      <div className="ph"><div><h1>Liquidation</h1><p>Every open loan, closest to liquidation first.</p></div><Net /></div>
      <VaultTabs />
      <div className="card">
        <Stats items={[["Open loans", rows.length], ["Debt", usd(rows.reduce((s, x) => s + x.h.debtUsd, 0))], ["Collateral", usd(rows.reduce((s, x) => s + x.h.collUsd, 0))], ["Need attention", rows.filter((x) => x.s[2] > 0).length]]} />
        <div className="tbar"><SearchBox value={q} onChange={setQ} placeholder="Search wallet or collateral" label="Search loans" /></div>
        <LoanTable many rows={rows} empty={loans.loading ? "Loading loans…" : loans.error ? "Spine's indexer did not answer, so borrowers cannot be listed." : "No open loans."} />
      </div>
    </section>
  );
}
