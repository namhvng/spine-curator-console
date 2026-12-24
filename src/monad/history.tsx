"use client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { createPublicClient, erc20Abi, http, multicall3Abi, type Abi, type Address, type PublicClient } from "viem";
import { fmt, nf, Seg } from "@/components/spine/kit";
import { ApyRows, useNetApy, type NetApy, type Rewards } from "./apy";
import { indexer } from "./app";
import { AAVE, aavePoolAbi, chain, controllerAbi, units, vaultAbi, type Vault } from "./core";

// The vault's past, read from Monad at old blocks. Nothing here is estimated from today's numbers except reward pay, which uses today's WMON price.
const Z = BigInt(0), DAY = 86_400, WEEK = 7 * DAY, BIG = BigInt(10) ** BigInt(27);
const MC3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as Address;
// A second public node with its own limit, so the chart does not slow down the rest of the page.
const past = createPublicClient({ chain, transport: http(process.env.NEXT_PUBLIC_MONAD_HISTORY_RPC || "https://rpc1.monad.xyz", { batch: { batchSize: 10 }, retryCount: 1 }) }) as PublicClient;
const STEPS = [300, 900, 1800, 3600, 2 * 3600, 4 * 3600, 8 * 3600, 12 * 3600, DAY, 2 * DAY, 4 * DAY, WEEK, 2 * WEEK, 4 * WEEK];
type Call = { address: Address; abi: Abi | readonly unknown[]; functionName: string; args?: readonly unknown[] };
type Hold = { a: string; assets: number; tvl: number; price: number; rate?: number };
type Snap = { t: number; total: number; price: number; debt: number; loanRate: number; perf: number; mgt: number; holds: Hold[] };
export type Point = { t: number; price: number; deposits: number; borrowed: number; apy?: NetApy };

/* eslint-disable @typescript-eslint/no-explicit-any */
async function at(client: PublicClient, blockNumber: bigint, calls: Call[]): Promise<{ t: number; r: any[] }> {
  const all = [{ address: MC3, abi: multicall3Abi.concat([{ type: "function", name: "getCurrentBlockTimestamp", inputs: [], outputs: [{ type: "uint256" }], stateMutability: "view" }] as any), functionName: "getCurrentBlockTimestamp" }, ...calls];
  const x = await client.multicall({ contracts: all as any, allowFailure: true, blockNumber, batchSize: 1_000_000 });
  const r = (x as any[]).map((y: any) => (y.status === "success" ? y.result : undefined));
  if (r[0] === undefined) throw new Error("Monad did not answer for an old block");
  return { t: Number(r[0]), r: r.slice(1) };
}

const rest = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Monad's public node refuses bursts, so ask in small groups and try a refused one again. */
async function paced<T, R>(list: T[], ask: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  const once = async (x: T, n = 0): Promise<R> => ask(x).catch(async (e) => { if (n >= 4) throw e; await rest(1000 * (n + 1)); return once(x, n + 1); });
  for (let i = 0; i < list.length; i += 8) {
    if (i) await rest(300);
    out.push(...(await Promise.all(list.slice(i, i + 8).map((x) => once(x)))));
  }
  return out;
}

async function readPast(client: PublicClient, v: Vault) {
  const { spineVaultCreateds: made } = await indexer<{ spineVaultCreateds: { blockTimestamp: string }[] }>("created", v.address);
  if (!made?.length) throw new Error("No creation date");
  const head = await client.getBlock(), now = Number(head.timestamp), born = Number(made[0].blockTimestamp);
  // Block times drift, so home in on the two dates that matter and draw straight lines between them.
  const find = async (t: number) => {
    let lo = { n: Number(head.number), t: now }, per = 0.35;
    for (let i = 0; i < 5 && Math.abs(lo.t - t) > 120; i++) {
      const n = Math.max(1, Math.round(lo.n + (t - lo.t) / per)), b = await client.getBlock({ blockNumber: BigInt(n) });
      const got = Number(b.timestamp);
      if (n !== lo.n && got !== lo.t) per = (got - lo.t) / (n - lo.n);
      lo = { n, t: got };
    }
    return lo;
  };
  const [a, b] = await Promise.all([find(born), find(born - WEEK)]);
  const block = (t: number) => { const [p, q] = t >= a.t ? [a, { n: Number(head.number), t: now }] : [b, a]; return BigInt(Math.round(p.n + ((t - p.t) / (q.t - p.t || 1)) * (q.n - p.n))); };
  const step = STEPS.find((s) => (now - born) / s <= 24) ?? STEPS[STEPS.length - 1];
  const times: number[] = [];
  for (let t = Math.ceil((born + 1) / step) * step; t < now - step / 4; t += step) times.push(t);
  times.push(now);

  const V = (functionName: string, args?: readonly unknown[]): Call => ({ address: v.address, abi: vaultAbi, functionName, args });
  const C = (functionName: string, args?: readonly unknown[]): Call => ({ address: v.controller, abi: controllerAbi, functionName, args });
  const SUBS = 12, CFGS = 60, one = BigInt(10) ** BigInt(v.decimals), d = v.asset.decimals;
  const first = await paced(times, (t) => at(client, t === now ? head.number : block(t), [
    V("totalAssets"), V("convertToAssets", [one]), V("perfFee"), V("mgtFee"), C("totalDebt"),
    ...Array.from({ length: SUBS }, (_, i) => V("subVaults", [BigInt(i)])), ...Array.from({ length: CFGS }, (_, i) => C("borrowConfigs", [BigInt(i)])),
  ]));
  const subs = [...new Set(first.flatMap(({ r }) => r.slice(5, 5 + SUBS).flatMap((s) => (s ? [String(s[0]).toLowerCase()] : []))))];
  const aave = (s: string) => AAVE.markets.find((m) => m.address.toLowerCase() === s);
  const priceOf = (s: string): Call => ({ address: s as Address, abi: vaultAbi, functionName: "convertToAssets", args: [BIG] });
  const second = await paced(times.map((t, i) => ({ t, on: Boolean(first[i].r[0]) })), async ({ t, on }) => (!on ? { t, r: [] } : at(client, t === now ? head.number : block(t), subs.flatMap((s): Call[] => {
    const m = aave(s);
    return [
      { address: s as Address, abi: erc20Abi, functionName: "balanceOf", args: [v.address] }, priceOf(s),
      m ? { address: m.aToken, abi: erc20Abi, functionName: "totalSupply" } : { address: s as Address, abi: vaultAbi, functionName: "totalAssets" },
      m ? { address: AAVE.pool, abi: aavePoolAbi, functionName: "getReserveData", args: [m.asset] } : priceOf(s),
    ];
  }))));
  // Each destination's rate is how much its share price grew over the week before, so start a week before the vault did.
  const early = await paced(subs.length ? Array.from({ length: 8 }, (_, i) => born - WEEK + (i * WEEK) / 8) : [], (t) => at(client, block(t), subs.map(priceOf)));
  const curve = subs.map((_, i) => [...early.map((e) => ({ t: e.t, p: e.r[i] })), ...second.map((e) => ({ t: e.t, p: e.r[i * 4 + 1] }))].flatMap((x) => (x.p ? [{ t: x.t, p: Number(x.p) }] : [])));
  const growth = (i: number, t: number, p: number) => {
    const c = curve[i], want = t - WEEK, k = c.findIndex((x) => x.t >= want);
    if (k < 0) return undefined;
    const hi = c[k], lo = c[k - 1], from = lo ? { t: want, p: lo.p + ((want - lo.t) / (hi.t - lo.t)) * (hi.p - lo.p) } : hi;
    return t - from.t < DAY / 2 ? undefined : ((p / from.p) ** ((365 * DAY) / (t - from.t)) - 1) * 100;
  };
  // Charts start at the launch, when a share was worth 1 and the vault was empty.
  const launch: Snap = { t: born, total: 0, price: 1, debt: 0, loanRate: 0, perf: 0, mgt: 0, holds: [] };
  return [launch, ...first.flatMap(({ t, r }, k): Snap[] => {
    if (r[0] === undefined || r[1] === undefined) return [];
    const loans = r.slice(5 + SUBS).filter((c) => c && c[7] > Z), lent = loans.reduce((s, c) => s + Number(c[7]), 0);
    return [{
      t, total: units(r[0], d), price: units(r[1], d), debt: units(r[4] ?? Z, d), loanRate: lent ? loans.reduce((s, c) => s + Number(c[7]) * Number(c[2]), 0) / lent / 100 : 0,
      perf: Number(r[2]?.[0] ?? 0) / 10_000, mgt: Number(r[3]?.[0] ?? 0) / 100,
      holds: subs.flatMap((s, i): Hold[] => {
        const [bal, p, tvl, x] = second[k].r.slice(i * 4, i * 4 + 4);
        if (!bal || !p) return [];
        return [{ a: s, assets: units(((bal as bigint) * (p as bigint)) / BIG, d), price: Number(p), tvl: Number(tvl ?? Z), rate: aave(s) ? (x ? Math.expm1(Number(x.currentLiquidityRate) / 1e27) * 100 : undefined) : growth(i, t, Number(p)) }];
      }),
    }];
  }).filter((s) => s.t > born)];
}
/* eslint-enable @typescript-eslint/no-explicit-any */

function toPoints(past: Snap[], rewards: Rewards | undefined, nowApy: NetApy | undefined): Point[] {
  const tvlNow: Record<string, number> = {};
  for (const s of past) for (const h of s.holds) tvlNow[h.a] = h.tvl;
  return past.map((s, i) => {
    const base = { t: s.t, price: s.price, deposits: s.total, borrowed: s.debt };
    if (i === past.length - 1 && nowApy && s.total) return { ...base, apy: nowApy };
    // An empty vault earns nothing.
    if (!s.total) return { ...base, apy: { gross: 0, fees: 0, net: 0, rewards: 0, tokens: "WMON", total: 0 } };
    if (s.holds.some((h) => h.rate === undefined)) return base;
    const gross = s.holds.reduce((t, h) => t + (h.assets / s.total) * h.rate!, 0) + (s.debt / s.total) * s.loanRate;
    const fees = s.mgt + Math.max(0, gross - s.mgt) * s.perf;
    const paid = (h: Hold) => {
      const m = rewards?.[h.a];
      if (!m?.tvl || !tvlNow[h.a] || !h.tvl) return 0;
      return (m.runs.reduce((t, [from, to, usd]) => t + (s.t >= from && s.t < to ? usd : 0), 0) * 36_500) / ((m.tvl * h.tvl) / tvlNow[h.a]);
    };
    const r = rewards ? s.holds.reduce((t, h) => t + (h.assets / s.total) * paid(h), 0) : undefined;
    const tokens = [...new Set(s.holds.flatMap((h) => rewards?.[h.a]?.tokens ?? []))].join(", ") || "WMON";
    return { ...base, apy: { gross, fees, net: gross - fees, rewards: r, tokens, total: gross - fees + (r ?? 0) } };
  });
}

// The last chart, shown while a fresh one loads.
const keep = (a: string) => `spine-monad-past-${a.toLowerCase()}`;
const kept = (a: string): Snap[] | undefined => { try { return JSON.parse(localStorage.getItem(keep(a)) ?? "null") ?? undefined; } catch { return undefined; } };

type View = "apy" | "price" | "deposits" | "borrowed";
export function History({ v, borrowed }: { v: Vault; borrowed?: boolean }) {
  const [view, setView] = useState<View>("apy");
  const net = useNetApy([v]);
  const q = useQuery({ queryKey: ["past", v.address], staleTime: 600_000, gcTime: 3_600_000, retry: 2, placeholderData: () => kept(v.address), queryFn: async () => { await rest(900); /* the page itself reads first: both nodes share one limit */ const rows = await readPast(past, v); try { localStorage.setItem(keep(v.address), JSON.stringify(rows)); } catch { /* only a shortcut */ } return rows; } });
  const points = q.data ? toPoints(q.data, net.rewards, net.of(v)) : [];
  return (
    <>
      <div className="ch-h"><h2>History</h2><Seg value={view} onChange={setView} options={[["apy", "APY"], ["price", "Share price"], ["deposits", "Deposits"], ...(borrowed ? [["borrowed", "Borrowed"] as [View, string]] : [])]} /></div>
      <Chart points={points} view={view} symbol={v.asset.symbol} empty={q.isPending || !net.settled ? "Loading history from Monad…" : q.error ? "Could not read this vault's history from Monad." : "Nothing to show yet."} wait={!net.settled} />
    </>
  );
}

const nice = (x: number) => { const p = 10 ** Math.floor(Math.log10(x || 1)), n = x / p; return ([1, 1.5, 2, 3, 4, 5, 6, 8].find((k) => n <= k) ?? 10) * p; };
/** Midnights to label, evenly spaced, so no date is written twice. */
function days(from: number, to: number, most: number) {
  const all: number[] = [], d = new Date(from * 1000);
  d.setHours(24, 0, 0, 0);
  for (; d.getTime() / 1000 <= to; d.setDate(d.getDate() + 1)) all.push(d.getTime() / 1000);
  const every = Math.max(1, Math.ceil(all.length / most));
  return all.filter((_, i) => i % every === 0);
}
const when = (t: number, long: boolean) => new Date(t * 1000).toLocaleString("en-US", long ? { month: "short", day: "numeric" } : { hour: "numeric", minute: "2-digit" });

function Chart({ points, view, symbol, empty, wait }: { points: Point[]; view: View; symbol: string; empty: string; wait: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const [on, setOn] = useState<number>();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth - 32));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pts = wait ? [] : points.filter((p) => view !== "apy" || (p.apy && p.deposits > 0));
  if (pts.length < 2 || !w) return <div ref={ref} className="hist"><div className="none">{empty}</div></div>;
  const val = (p: Point) => (view === "apy" ? p.apy!.total : view === "price" ? p.price : view === "deposits" ? p.deposits : p.borrowed);
  const ys = pts.map(val), top = Math.max(...ys), low = Math.min(...ys), gap = Math.max(top - low, 0.00001) * 0.15;
  const [lo, hi] = view === "price" ? [low - gap, top + gap] : [Math.min(0, low), nice(top * 1.05 || 1)];
  const h = 220, L = 0, R = w - 62, T = 8, B = h - 26, t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const x = (t: number) => L + ((t - t0) / (t1 - t0 || 1)) * (R - L), y = (n: number) => B - ((n - lo) / (hi - lo)) * (B - T);
  // Money moves in jumps, so those two views step from one amount to the next.
  const jump = view === "deposits" || view === "borrowed";
  const path = (f: (p: Point) => number) => pts.map((p, i) => (i && (jump || (view === "apy" && !pts[i - 1].deposits)) ? `H${x(p.t).toFixed(1)}V${y(f(p)).toFixed(1)}` : `${i ? "L" : "M"}${x(p.t).toFixed(1)} ${y(f(p)).toFixed(1)}`)).join("");
  const label = (n: number) => (view === "apy" ? `${nf(n, 1)}%` : view === "price" ? nf(n, 6) : fmt(n));
  const line = path(val), base = `L${R} ${B}L${L} ${B}Z`, net = path((p) => p.apy?.net ?? 0), long = t1 - t0 > 2 * DAY;
  const n = Math.max(1, Math.min(6, Math.floor(R / 90))), marks = long ? days(t0, t1, n) : Array.from({ length: n + 1 }, (_, i) => t0 + ((t1 - t0) * i) / n), act = on === undefined ? undefined : pts[Math.min(on, pts.length - 1)];
  const pick = (clientX: number) => { const px = clientX - ref.current!.getBoundingClientRect().left - 16; setOn(pts.reduce((b, p, i) => (Math.abs(x(p.t) - px) < Math.abs(x(pts[b].t) - px) ? i : b), 0)); };
  const token = pts[pts.length - 1].apy?.tokens ?? "WMON", wide = view === "apy" ? 230 : 180;
  const last = pts[pts.length - 1];
  return (
    <div ref={ref} className="hist">
      <div className="key">{view === "apy" ? <><span><i style={{ background: "#6e56cf" }} />Net yield</span><span><i style={{ background: "#0d9488" }} />{token} rewards</span></> : <span>{view === "price" ? `${symbol} for one vault share` : view === "deposits" ? `${symbol} in the vault` : `${symbol} lent out`}</span>}</div>
      <svg width={w} height={h} role="img" tabIndex={0} aria-label={`${view === "apy" ? "Net APY" : view === "price" ? "Share price" : view === "deposits" ? "Deposits" : "Borrowed"} from ${label(val(pts[0]))} to ${label(val(last))}. Use the arrow keys to step through.`}
        onPointerMove={(e) => pick(e.clientX)} onPointerDown={(e) => pick(e.clientX)} onPointerLeave={() => setOn(undefined)} onBlur={() => setOn(undefined)} onFocus={() => setOn(pts.length - 1)}
        onKeyDown={(e) => { const k = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0; if (k) { e.preventDefault(); setOn(Math.max(0, Math.min(pts.length - 1, (on ?? pts.length - 1) + k))); } }}>
        <rect width={w} height={h} fill="transparent" />
        {[0, 1, 2, 3].map((i) => { const g = lo + ((hi - lo) * i) / 3; return <g key={i}><line x1={L} x2={R} y1={y(g)} y2={y(g)} stroke="var(--line)" /><text x={w} y={y(g) + 4} textAnchor="end">{label(g)}</text></g>; })}
        {marks.map((t) => { const at = x(t); return <text key={t} x={at} y={h - 4} textAnchor={at < 24 ? "start" : at > R - 24 ? "end" : "middle"}>{when(t, long)}</text>; })}
        {view === "apy" ? <>
          <path d={`${line}${base}`} fill="#0d9488" opacity=".22" /><path d={`${net}${base}`} fill="var(--card)" /><path d={`${net}${base}`} fill="#6e56cf" opacity=".18" />
          <path d={net} fill="none" stroke="#6e56cf" strokeWidth="2" strokeLinejoin="round" /><path d={line} fill="none" stroke="#0d9488" strokeWidth="2" strokeLinejoin="round" />
        </> : <><path d={`${line}${base}`} fill="#6e56cf" opacity=".12" /><path d={line} fill="none" stroke="#6e56cf" strokeWidth="2" strokeLinejoin="round" /></>}
        {act && <g pointerEvents="none"><line x1={x(act.t)} x2={x(act.t)} y1={T} y2={B} stroke="var(--mute)" strokeDasharray="3 3" /><circle cx={x(act.t)} cy={y(val(act))} r="4.5" fill={view === "apy" ? "#0d9488" : "#6e56cf"} stroke="var(--card)" strokeWidth="2" />{view === "apy" && <circle cx={x(act.t)} cy={y(act.apy!.net)} r="4.5" fill="#6e56cf" stroke="var(--card)" strokeWidth="2" />}</g>}
      </svg>
      {act && <div className={`apy-tip${view === "apy" ? "" : " s"}`} style={{ left: Math.max(4, x(act.t) + 16 > wide + 20 ? x(act.t) + 16 - wide - 12 : Math.min(w + 28 - wide, x(act.t) + 28)), top: 40 }}>
        <b>{new Date(act.t * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</b>
        {view === "apy" ? <ApyRows a={act.apy!} /> : <span>{view === "price" ? "Share price" : view === "deposits" ? "Deposits" : "Borrowed"}<i>{view === "price" ? nf(act.price, 6) : `${nf(val(act))} ${symbol}`}</i></span>}
      </div>}
    </div>
  );
}
