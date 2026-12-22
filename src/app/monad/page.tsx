"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueries } from "@tanstack/react-query";
import { useState } from "react";
import { isAddress } from "viem";
import { SearchBox } from "@/components/spine/bits";
import { Empty, fa, nf, Stats, tok, usd } from "@/components/spine/kit";
import { Curator, fetchJson, Net, TokenIcon, useMonad, useVaults, type HistoryRow } from "@/monad/app";
import type { Vault } from "@/monad/core";

const val = (v: Vault, x: bigint) => tok(x, v.asset.decimals) * (v.debtFeed.price ?? 0);

export default function Earn() {
  const router = useRouter();
  const { data, isPending } = useVaults();
  const open = useMonad((s) => s.open);
  const [q, setQ] = useState("");
  const [addr, setAddr] = useState("");
  const vaults = data?.vaults ?? [];
  const hist = useQueries({ queries: vaults.map((v) => ({ queryKey: ["apy", v.address], staleTime: 300_000, queryFn: async () => (await fetchJson<{ rows: HistoryRow[] }>(`/monad/api/spine?kind=history&unit=hour&address=${v.address}`)).rows.sort((a, b) => b.timestamp - a.timestamp)[0]?.apy ?? 0 })) });
  const apy = (v: Vault) => hist[vaults.indexOf(v)]?.data ?? 0;
  const best = [...vaults].sort((a, b) => apy(b) - apy(a))[0];
  const rows = vaults.filter((v) => `${v.name} ${v.asset.symbol} ${v.collaterals.map((c) => c.token.symbol).join(" ")}`.toLowerCase().includes(q.trim().toLowerCase()));
  const go = () => { if (isAddress(addr.trim())) { open(addr.trim() as `0x${string}`); router.push(`/monad/lend/${addr.trim()}`); } };
  return (
    <section className="page wrap">
      <div className="ph"><div><h1>Lending markets</h1><p>Compare vaults by curator, strategy, liquidity and net yield.</p></div><Net /></div>
      <div className="card">
        <Stats items={[
          ["Total deposits", usd(vaults.reduce((s, v) => s + val(v, v.totalAssets), 0)), `Across ${vaults.length} vault${vaults.length === 1 ? "" : "s"}`],
          ["Available liquidity", usd(vaults.reduce((s, v) => s + val(v, v.available), 0)), "Not lent out"],
          ["Best APY", best && apy(best) > 0 ? `${nf(apy(best))}%` : "--", best && apy(best) > 0 ? best.name : "No yield yet", "v"],
          ["Strategies", new Set(vaults.flatMap((v) => v.subVaults.filter((s) => s.active).map((s) => s.address))).size, "Where idle money earns"],
        ]} />
        <div className="tbar"><SearchBox value={q} onChange={setQ} placeholder="Search vault or asset" label="Search vaults" /></div>
        <div className="scroll">
          <table className="tb stack la">
            <thead><tr>{["Vault / Asset", "Curator", "Strategy", "Collateral", "Total deposits", "Available", "Net APY"].map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>
              {rows.map((v) => (
                <tr key={v.address} className="lnk" onClick={() => router.push(`/monad/lend/${v.address}`)}>
                  <td data-l="Vault"><Link className="asset" href={`/monad/lend/${v.address}`} onClick={(e) => e.stopPropagation()}><TokenIcon t={v.asset} /><div>{v.name}<small>{v.asset.symbol} · {v.symbol}</small></div></Link></td>
                  <td data-l="Curator"><Curator v={v} /></td>
                  <td data-l="Strategy" style={{ whiteSpace: "normal", maxWidth: 210 }}>{v.subVaults.filter((s) => s.active).map((s) => s.provider ?? s.name).filter((x, i, a) => a.indexOf(x) === i).join(", ") || "—"}</td>
                  <td data-l="Collateral"><span className="ics">{v.collaterals.length ? v.collaterals.map((c) => <TokenIcon key={c.token.address} t={c.token} z={24} />) : "—"}</span></td>
                  <td data-l="Total deposits">{fa(v.totalAssets, v.asset.decimals, v.asset.symbol)}<br /><small className="mute">{usd(val(v, v.totalAssets))}</small></td>
                  <td data-l="Available">{fa(v.available, v.asset.decimals, v.asset.symbol)}<br /><small className="mute">{usd(val(v, v.available))}</small></td>
                  <td data-l="Net APY" className="green">{apy(v) > 0 ? `${nf(apy(v))}%` : "--"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <Empty><b>{isPending ? "Loading vaults…" : data?.failed ? "Could not read the vaults from Monad." : q ? "No vaults found." : "Spine has not listed a vault on Monad yet."}</b>{!isPending && !data?.failed && !q && <>Open one by address below, or see every vault under <Link className="vio" href="/monad/vaults">Vaults</Link>.</>}</Empty>}
        </div>
        <div className="open-by"><input value={addr} onChange={(e) => setAddr(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} placeholder="Open a vault by address 0x…" spellCheck={false} aria-label="Vault address" /><button className="sbtn" disabled={!isAddress(addr.trim())} onClick={go}>Open vault</button></div>
      </div>
    </section>
  );
}
