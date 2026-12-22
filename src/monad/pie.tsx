"use client";
import { useState } from "react";
import { Empty, fa, nf } from "@/components/spine/kit";
import { TokenIcon, useMorphoVaults } from "./app";
import type { Vault } from "./core";

const Z = BigInt(0);
// Loans are always violet and idle money grey. Destinations take the rest in the order the vault lists them.
const HUES = ["light-dark(#f47230,#e76624)", "light-dark(#00b894,#00a888)", "light-dark(#f2a600,#d28e05)", "light-dark(#ee7fac,#e24d8b)", "light-dark(#008a17,#0aac23)"];
const GREY = "light-dark(#b4b4b4,#5c5c66)";

/** Where the vault's money sits: a ring, with the table as its key. */
export function Allocation({ v }: { v: Vault }) {
  const [on, setOn] = useState<string>();
  const { data: morpho } = useMorphoVaults([v.asset.address]);
  const d = v.asset.decimals, s = v.asset.symbol, all = v.totalAssets;
  const routed = v.subVaults.reduce((t, x) => t + x.assets, Z), loose = v.available > routed ? v.available - routed : Z;
  const rows = [
    { id: "loans", name: "Fixed-rate loans", n: v.totalDebt, c: "light-dark(#6e56cf,#8f7ae6)", note: "", url: undefined as string | undefined, logo: undefined as string | undefined },
    ...v.subVaults.map((x, i) => ({ id: x.address as string, name: x.name, n: x.assets, c: HUES[i] ?? GREY, note: x.active ? "" : "Off", url: x.url, logo: x.logo ?? (morpho?.has(x.address.toLowerCase()) ? "/logos/morpho.png" : undefined) })),
    { id: "idle", name: "Idle", n: loose, c: GREY, note: "", url: undefined, logo: undefined },
  ].map((r) => ({ ...r, f: all > Z ? Number(r.n) / Number(all) : 0 }));
  if (all === Z) return <Empty><b>Nothing deposited yet.</b></Empty>;
  const drawn = rows.filter((r) => r.f >= 0.0005), sum = drawn.reduce((t, r) => t + r.f, 0) || 1;
  const R = 62, len = 2 * Math.PI * R, gap = drawn.length > 1 ? 3 : 0;
  const act = rows.find((r) => r.id === on);
  return (
    <div className="alloc">
      <svg viewBox="0 0 160 160" role="img" aria-label={drawn.map((r) => `${r.name} ${nf(r.f * 100, 1)}%`).join(", ")} onMouseLeave={() => setOn(undefined)}>
        {drawn.map((r, i) => {
          const start = drawn.slice(0, i).reduce((t, x) => t + x.f, 0) / sum;
          return <circle key={r.id} cx="80" cy="80" r={R} fill="none" strokeWidth={on === r.id ? 28 : 24} style={{ stroke: r.c, opacity: on && on !== r.id ? 0.35 : 1 }} strokeDasharray={`${Math.max(1, (r.f / sum) * len - gap)} ${len}`} strokeDashoffset={-start * len} transform="rotate(-90 80 80)" onMouseEnter={() => setOn(r.id)} onClick={() => setOn(r.id)} />;
        })}
        <text x="80" y="78" textAnchor="middle" className="big">{act ? `${nf(act.f * 100, 1)}%` : fa(all, d, "").trim()}</text>
        <text x="80" y="95" textAnchor="middle">{act ? fa(act.n, d, s) : s}</text>
      </svg>
      <table className="tb"><thead><tr><th>Allocation</th><th>Amount</th><th>Share</th></tr></thead><tbody>
        {rows.map((r) => <tr key={r.id} className={on === r.id ? "on" : ""} onMouseEnter={() => setOn(r.id)} onMouseLeave={() => setOn(undefined)}>
          <td><span className="who"><i style={{ background: r.c }} />{r.logo && <TokenIcon t={{ symbol: r.name, icon: r.logo }} z={24} tip={false} />}<span>{r.url ? <a href={r.url} target="_blank" rel="noreferrer">{r.name}</a> : r.name}{r.note && <small>{r.note}</small>}</span></span></td><td>{Number(r.n) / 10 ** d >= 0.005 ? fa(r.n, d, s) : `0 ${s}`}</td><td>{nf(r.f * 100, 1)}%</td></tr>)}
      </tbody></table>
    </div>
  );
}
