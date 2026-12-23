"use client";
import Link from "next/link";
import { use, useEffect, useState } from "react";
import { fa, nf, Stats, Tabs } from "@/components/spine/kit";
import { Addr, Curator, Loading, TokenIcon, useMonad, useVault } from "@/monad/app";
import { Credit, Overview, Routing, Settings, Timelocks } from "@/monad/manage";

type T = "overview" | "routing" | "credit" | "timelocks" | "fees";
const TABS: [T, string][] = [["overview", "Overview"], ["credit", "Creditbooks"], ["routing", "Routing"], ["fees", "Fees and roles"], ["timelocks", "Timelocks"]];

export default function Manage({ params }: { params: Promise<{ vault: string }> }) {
  const { vault } = use(params);
  const q = useVault(vault);
  const open = useMonad((s) => s.open);
  const [tab, setTab] = useState<T>("overview");
  useEffect(() => {
    const read = () => { const h = location.hash.slice(1) as T; if (TABS.some(([k]) => k === h)) setTab(h); };
    read();
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);
  useEffect(() => { if (q.data && !q.data.listed) open(q.data.address); }, [q.data, open]);
  const v = q.data;
  if (!v) return <Loading q={q} what="vault" />;
  // The page opens on the last copy this browser saved. Forms start again once the live values are in, so none keeps an old one.
  const live = q.isPlaceholderData ? "saved" : "live";
  const go = (t: T) => { setTab(t); history.replaceState(null, "", `#${t}`); };
  return (
    <section className="page wrap">
      <Link className="back" href="/monad/vaults">← Vaults</Link>
      <div className="dh"><div className="l"><TokenIcon t={v.asset} z={44} /><div><h1>{v.name} <span className="tk">{v.symbol}</span></h1><div className="meta"><Curator v={v} /> Vault <Addr a={v.address} /> Controller <Addr a={v.controller} />{v.paused && <span className="tag r">Vault paused</span>}{v.controllerPaused && <span className="tag r">Controller paused</span>}</div></div></div><a className="btn" href={`/monad/vaults/launch?vault=${v.address}`}>Launch guide</a></div>
      <div className="card" style={{ marginBottom: 16 }}>
        <Stats items={[["Total deposits", fa(v.totalAssets, v.asset.decimals, v.asset.symbol)], ["Lent out", fa(v.totalDebt, v.asset.decimals, v.asset.symbol)], ["Available", fa(v.available, v.asset.decimals, v.asset.symbol)], ["Share price", nf(v.sharePrice, 6)]]} />
        <Tabs value={tab} options={TABS} onChange={go} />
      </div>
      {{ overview: <Overview v={v} />, credit: <Credit key={live} v={v} />, routing: <Routing key={live} v={v} />, fees: <Settings key={live} v={v} />, timelocks: <Timelocks key={live} v={v} /> }[tab]}
    </section>
  );
}
