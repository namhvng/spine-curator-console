"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { fa, nf, Seg } from "@/components/spine/kit";
import { roomFor, units, type Market, type Vault } from "./core";

const Z = BigInt(0);
const day = (t: number) => new Date(t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const nice = (x: number) => { const p = 10 ** Math.floor(Math.log10(x || 1)), n = x / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 4 ? 4 : n <= 5 ? 5 : n <= 8 ? 8 : 10) * p; };

/** How much can be borrowed at or below each fixed rate. `want` marks a loan of that size. */
export function DepthChart({ v, m, now, want = 0 }: { v: Vault; m: Market; now: number; want?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const [on, setOn] = useState<number>();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const d = v.asset.decimals, s = v.asset.symbol;
  const steps = m.offers.map((o) => ({ rate: o.rate / 100, n: units(roomFor(o, now), d) })).filter((x) => x.n > 0).sort((a, b) => a.rate - b.rate)
    .reduce<{ rate: number; n: number; to: number }[]>((l, x) => [...l, { ...x, to: x.n + (l.at(-1)?.to ?? 0) }], []);
  const total = steps.at(-1)?.to ?? 0, free = units(v.available, d);
  const h = 230, L = 14, R = w - 52, T = 14, B = h - 28;
  if (!steps.length) return <div ref={ref} className="depth"><p className="mute small" style={{ padding: "40px 0", textAlign: "center" }}>{m.maturity <= now ? "This market has ended." : "Nothing left to borrow in this market."}</p></div>;
  const hi = nice(total * 1.05), bw = (R - L) / steps.length;
  const y = (n: number) => B - (n / hi) * (B - T);
  const line = `M${L} ${B}` + steps.map((x, i) => `V${y(x.to).toFixed(1)}H${(L + bw * (i + 1)).toFixed(1)}`).join("");
  const act = on === undefined ? undefined : steps[on];
  const cut = Math.min(want, total);
  return (
    <div ref={ref} className="depth" onMouseLeave={() => setOn(undefined)}>
      {w > 0 && (
        <svg width={w} height={h} role="img" aria-label={`${nf(total)} ${s} can be borrowed between ${steps[0].rate}% and ${steps.at(-1)!.rate}%`}>
          {[0, 0.25, 0.5, 0.75, 1].map((f) => <g key={f}><line x1={L} x2={R} y1={y(hi * f)} y2={y(hi * f)} stroke="var(--line)" /><text x={w - 4} y={y(hi * f) + 4} textAnchor="end">{nf(hi * f, 0)}</text></g>)}
          <path d={`${line}V${B}Z`} fill="var(--vio)" opacity=".13" />
          {on !== undefined && act && <rect x={L + bw * on} y={y(act.to)} width={bw} height={B - y(act.to)} fill="var(--vio)" opacity=".12" />}
          {cut > 0 && steps.map((x, i) => { const from = x.to - x.n, top = Math.min(cut, x.to); return top > from ? <rect key={x.rate} x={L + bw * i + 1} y={y(top)} width={bw - 2} height={y(from) - y(top)} fill="var(--vio)" opacity=".75" /> : null; })}
          <path d={line} fill="none" stroke="var(--vio)" strokeWidth="2" strokeLinejoin="round" />
          {free < total && <g><line x1={L} x2={R} y1={y(free)} y2={y(free)} stroke="var(--mute)" strokeDasharray="4 4" /><text x={R} y={y(free) - 6} textAnchor="end" className="cap">In the vault now: {nf(free)}</text></g>}
          {steps.map((x, i) => (bw > 44 || i % 2 === 0) && <text key={x.rate} x={L + bw * (i + 0.5)} y={h - 8} textAnchor="middle">{x.rate}%</text>)}
          {steps.map((x, i) => <rect key={x.rate} x={L + bw * i} y={0} width={bw} height={h} fill="transparent" tabIndex={0} aria-label={`${x.rate}%: ${nf(x.n)} ${s}, ${nf(x.to)} ${s} up to this rate`} onMouseEnter={() => setOn(i)} onFocus={() => setOn(i)} onBlur={() => setOn(undefined)} onClick={() => setOn(i)} />)}
        </svg>
      )}
      {act && on !== undefined && <div className="depth-tip" style={{ left: Math.max(84, Math.min(w - 84, L + bw * (on + 0.5))), top: Math.max(58, y(act.to) - 8) }}><b>{act.rate}% fixed</b><span>At this rate<i>{nf(act.n)} {s}</i></span><span>Up to this rate<i>{nf(act.to)} {s}</i></span></div>}
    </div>
  );
}

/** Markets that share a collateral, as links between their terms. */
export function Terms({ v, m, now }: { v: Vault; m: Market; now: number }) {
  const list = v.markets.filter((x) => x.collateral.token.address === m.collateral.token.address && (x.maturity > now || x.key === m.key) && (x.key === m.key || x.offers.some((o) => o.limit > Z))).sort((a, b) => a.maturity - b.maturity);
  if (list.length < 2) return null;
  return <nav className="tabs subtabs terms" aria-label="Maturity">{list.map((x) => <Link key={x.key} className={x.key === m.key ? "on" : ""} aria-current={x.key === m.key ? "page" : undefined} href={`/monad/borrow/${v.address}/${x.key}`}>{day(x.maturity)}<small>{left(x.maturity - now)}</small></Link>)}</nav>;
}
const left = (s: number) => (s <= 0 ? "ended" : s < 86400 ? "under a day" : `${Math.round(s / 86400)} days`);

/** The same chart on the curator's page, with a switch between markets. */
export function DepthCard({ v, now }: { v: Vault; now: number }) {
  const list = v.markets.filter((x) => x.maturity > now && x.offers.some((o) => o.limit > Z)).sort((a, b) => a.collateral.token.symbol.localeCompare(b.collateral.token.symbol) * -1 || a.maturity - b.maturity);
  const [key, setKey] = useState("");
  const m = list.find((x) => x.key === key) ?? list[0];
  if (!m) return null;
  const total = m.offers.reduce((t, o) => t + roomFor(o, now), Z);
  return (
    <div className="card">
      <div className="mhead"><div><h2>Depth</h2><p>{fa(total, v.asset.decimals, v.asset.symbol)} left to borrow against {m.collateral.token.symbol}, due {day(m.maturity)}.</p></div>
        <Seg value={m.key} onChange={setKey} options={list.map((x) => [x.key, `${x.collateral.token.symbol.startsWith("PT-") ? x.collateral.token.symbol.split("-").slice(0, 2).join("-") : x.collateral.token.symbol} · ${day(x.maturity)}`])} /></div>
      <DepthChart v={v} m={m} now={now} />
    </div>
  );
}
