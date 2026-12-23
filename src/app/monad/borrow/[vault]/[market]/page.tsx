"use client";
import Link from "next/link";
import { use, useEffect, useState } from "react";
import { encodeFunctionData, erc20Abi, formatUnits, parseUnits } from "viem";
import { Empty, fa, Kv, Meter, nf, pct, Seg, Stats } from "@/components/spine/kit";
import { Addr, Loading, Net, Steps, TokenIcon, Unverified, useGate, useMe, useNow, useRun, useVault, type Run } from "@/monad/app";
import { Exit, Multiply, usePt, usePts } from "@/monad/multiply";
import { DepthChart, Terms } from "@/monad/depth";
import { controllerAbi, feedStale, health, minOf, owedAtMaturity, presentValue, roomFor, span, splitBorrow, type Market, type Position, type Vault } from "@/monad/core";

const Z = BigInt(0);
const parse = (s: string, d: number) => { try { return parseUnits(s.replace(/,/g, "") || "0", d); } catch { return BigInt(-1); } };
const date = (t: number) => new Date(t * 1000).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" }) + " UTC";

export default function MarketPage({ params }: { params: Promise<{ vault: string; market: string }> }) {
  const { vault, market } = use(params);
  const q = useVault(vault);
  const now = useNow();
  const [want, setWant] = useState(0);
  const v = q.data;
  if (!v) return <Loading q={q} what="market" />;
  const m = v.markets.find((x) => x.key === market.toLowerCase());
  if (!m) return <section className="page wrap"><Link className="back" href="/monad/borrow">← Borrow markets</Link><div className="card"><Empty><b>This market is not in the vault.</b></Empty></div></section>;
  const d = v.asset.decimals, s = v.asset.symbol, c = m.collateral;
  const free = minOf(m.offers.reduce((t, o) => t + roomFor(o, now), Z), v.available);
  const first = m.offers.find((o) => roomFor(o, now) > Z);
  const stale = feedStale(c.feed, now) || feedStale(v.debtFeed, now);
  return (
    <section className="page wrap">
      <Link className="back" href="/monad/borrow">← Borrow markets</Link>
      <div className="dh"><div className="l"><span className="ics"><TokenIcon t={v.asset} z={44} /><TokenIcon t={c.token} z={32} /></span><div><h1>Borrow {s} <span className="tk">with {c.token.symbol}</span></h1><div className="meta">{v.name} <Unverified v={v} /> · <Addr a={v.address} /></div></div></div><Net /></div>
      {stale && <p className="note note-warn">A price feed is out of date, so borrowing is likely to fail until it updates.</p>}
      <Terms v={v} m={m} now={now} />
      <div className="split">
        <div className="mgap">
          <div className="card">
            <Stats items={[["Lowest rate", first ? `${first.rate / 100}%` : "Full", "Fixed until maturity", "v"], ["Available", fa(free, d, s), "At all rates"], ["Maturity", m.maturity > now ? `in ${span(m.maturity - now)}` : "Ended", date(m.maturity)], ["Max LTV", `${c.ltv / 100}%`, `Liquidation at ${c.lltv / 100}%`]]} />
            <div className="mhead"><div><h2>Creditbooks</h2><p>How much you can borrow at or below each rate. Cheapest fills first.</p></div></div>
            <DepthChart v={v} m={m} now={now} want={want} />
            <div className="scroll"><table className="tb stack la"><thead><tr><th>Fixed rate</th><th>Can borrow now</th><th>Limit at maturity</th><th>Used</th></tr></thead><tbody>
              {m.offers.filter((o) => o.limit > Z || o.borrowed > Z).map((o) => <tr key={o.rate}><td className="green">{o.rate / 100}%</td><td data-l="Can borrow now">{fa(roomFor(o, now), d, s)}</td><td data-l="Limit">{fa(o.limit, d, s)}</td><td data-l="Used"><Meter f={o.limit > Z ? Number(o.borrowed) / Number(o.limit) : 0} />{o.limit > Z ? pct(Number(o.borrowed) / Number(o.limit), 0) : "Closed"}</td></tr>)}
            </tbody></table></div>
          </div>
          <Positions v={v} m={m} now={now} />
          <div className="card posc"><div className="ph2"><h2>Terms</h2></div>
            <Kv k="Soft liquidation LTV" v={`${c.softLltv / 100}%`} /><Kv k="Liquidation LTV" v={`${c.lltv / 100}%`} /><Kv k="Liquidation penalty" v={`${c.liqPenalty / 100}%`} />
            <Kv k="Early exit penalty" v={`${(m.offers[0]?.earlyExit ?? 0) / 100}%`} /><Kv k="Grace period after maturity" v={m.offers[0]?.grace ? span(m.offers[0].grace) : "None"} /><Kv k="Smallest loan" v={fa(m.offers[0]?.min ?? Z, d, s)} />
            <Kv k={`${c.token.symbol} price`} v={<>{c.feed.price ? `$${nf(c.feed.price, 4)}` : "—"} <span className={feedStale(c.feed, now) ? "red" : "mute"}>{c.feed.updatedAt ? `${span(Math.max(1, now - c.feed.updatedAt))} old` : "no price"}</span></>} /><Kv k="Price feed" v={<Addr a={c.feed.address} />} />
          </div>
        </div>
        <aside><Panel key={m.key} v={v} m={m} now={now} onWant={setWant} /></aside>
      </div>
    </section>
  );
}

function Panel({ v, m, now, onWant }: { v: Vault; m: Market; now: number; onWant: (n: number) => void }) {
  const [mode, setMode] = useState<"borrow" | "collateral" | "loop" | "exit">("borrow");
  const pt = usePt(m);
  // Multiply trades through Pendle, so it needs PT collateral. Elsewhere the tab points to the vault's PT market.
  const pts = usePts(), other = pt ? undefined : v.markets.find((x) => x.maturity > now && (pts[x.collateral.token.address.toLowerCase()]?.expiry ?? 0) > now && x.offers.some((o) => roomFor(o, now) > Z));
  const [add, setAdd] = useState("");
  const [take, setTake] = useState("");
  useEffect(() => { if (location.hash === "#multiply") setMode("loop"); }, []);
  const to = (x: typeof mode) => { setMode(x); setAdd(""); setTake(""); };
  const { data: me } = useMe(v);
  const gate = useGate();
  const r = useRun();
  const c = m.collateral, d = v.asset.decimals, s = v.asset.symbol;
  const mine = me?.collateral[c.token.address.toLowerCase()] ?? { wallet: Z, deposited: Z, allowance: Z };
  const a = parse(add, c.token.decimals), b = parse(take, mode === "borrow" ? d : c.token.decimals);
  const want = mode === "borrow" && b > Z ? Number(b) / 10 ** d : 0;
  useEffect(() => onWant(want), [want, onWant]);
  const plan = splitBorrow(m.offers, b > Z ? b : Z, now);
  const owed = plan.parts.reduce((t, p) => t + owedAtMaturity(p.amount, p.offer.rate, m.maturity, now), Z);
  const got = plan.parts.reduce((t, p) => t + p.amount, Z);
  const avg = got > Z ? plan.parts.reduce((t, p) => t + Number(p.amount) * p.offer.rate, 0) / Number(got) / 100 : 0;
  const after = me ? (mode === "borrow" ? health(v, me, c, now, b > Z ? b : Z, a > Z ? a : Z) : health(v, me, c, now, Z, b > Z ? -b : Z)) : undefined;
  const cur = me ? health(v, me, c, now) : undefined;
  const maxLtv = c.ltv / 10000;
  const room = cur && v.debtFeed.price ? Math.max(0, ((cur.collUsd + (a > Z ? Number(a) / 10 ** c.token.decimals : 0) * (c.feed.price ?? 0)) * maxLtv - cur.debtUsd) / v.debtFeed.price) : 0;
  const bad = a < Z || b < Z ? "Enter a number" : !me ? "" : m.maturity <= now && mode === "borrow" ? "This market has ended"
    : a > mine.wallet ? `Not enough ${c.token.symbol}`
    : mode === "collateral" && b > mine.deposited ? "More than you deposited"
    : mode === "borrow" && b > v.available ? "Not enough liquidity in the vault"
    : mode === "borrow" && plan.short > Z ? "More than the offers have left, or below the smallest loan"
    : after && after.debt > Z && after.ltv > maxLtv && b > Z ? "Over the max LTV" : v.controllerPaused ? "Borrowing is paused" : "";
  const go = async () => {
    if (!me) return;
    const steps: Run[] = [];
    const call = (label: string, functionName: "depositCollateral" | "withdrawCollateral", amount: bigint) => steps.push({ label, to: v.controller, data: encodeFunctionData({ abi: controllerAbi, functionName, args: [me.address, c.token.address, amount] }) });
    if (mode === "borrow") {
      if (a > Z) {
        if (mine.allowance < a) steps.push({ label: `Approve ${c.token.symbol}`, to: c.token.address, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [v.controller, a] }) });
        call(`Deposit ${c.token.symbol}`, "depositCollateral", a);
      }
      plan.parts.forEach((p) => steps.push({ label: `Borrow at ${p.offer.rate / 100}%`, to: v.controller, data: encodeFunctionData({ abi: controllerAbi, functionName: "borrow", args: [me.address, c.token.address, m.maturity, p.offer.rate, p.amount, "0x"] }) }));
    } else call(`Withdraw ${c.token.symbol}`, "withdrawCollateral", b);
    if (await r.run(steps)) { setAdd(""); setTake(""); }
  };
  return (
    <div className="card panel">
      {mode === "exit" || mode === "collateral" ? <div className="back2"><button onClick={() => to(mode === "exit" ? "loop" : "borrow")}>← Back</button><b>{mode === "exit" ? "Exit position" : "Withdraw collateral"}</b></div>
        : (pt || other) && <Seg value={mode} onChange={to} options={[["borrow", "Borrow"], ["loop", "Multiply"]]} />}
      {mode === "loop" && !pt ? <div className="elsewhere"><p>Multiply works with PT collateral, not {c.token.symbol}.</p>{other && <Link className="go" href={`/monad/borrow/${v.address}/${other.key}#multiply`}>Multiply {other.collateral.token.symbol}</Link>}</div> : mode === "loop" ? <Multiply v={v} m={m} now={now} /> : mode === "exit" ? <Exit v={v} m={m} now={now} /> : <>
      {mode === "borrow" && <div className="amt"><div className="t"><span>Add collateral</span><span><TokenIcon t={c.token} z={18} />{c.token.symbol}</span></div><input id="collateral" inputMode="decimal" placeholder="0.00" value={add} onChange={(e) => setAdd(e.target.value)} aria-label="Collateral amount" /><div className="cap"><span>Wallet<b>{fa(mine.wallet, c.token.decimals, c.token.symbol)}</b></span><button className="max" onClick={() => setAdd(formatUnits(mine.wallet, c.token.decimals))}>Max</button></div></div>}
      <div className="amt"><div className="t"><span>{mode === "borrow" ? "Borrow" : "Withdraw collateral"}</span><span><TokenIcon t={mode === "borrow" ? v.asset : c.token} z={18} />{mode === "borrow" ? s : c.token.symbol}</span></div><input id="take" inputMode="decimal" placeholder="0.00" value={take} onChange={(e) => setTake(e.target.value)} aria-label={mode === "borrow" ? "Borrow amount" : "Withdraw amount"} /><div className="cap"><span>{mode === "borrow" ? "Up to max LTV" : "Deposited"}<b>{mode === "borrow" ? `${nf(room)} ${s}` : fa(mine.deposited, c.token.decimals, c.token.symbol)}</b></span></div></div>
      {mode === "borrow" && <><Kv k="Fixed rate" v={avg ? `${nf(avg)}%` : "—"} /><Kv k="Owed at maturity" v={owed > Z ? fa(owed, d, s) : "—"} /></>}
      <Kv k="LTV" v={after ? <>{pct(cur!.ltv, 1)}{a > Z || b > Z ? <> → <b className={after.ltv > maxLtv ? "red" : ""}>{pct(after.ltv, 1)}</b></> : null}</> : "—"} />
      <div className="err">{(add || take) && bad}</div>
      <button className="go" disabled={gate.ready && (r.busy || !me || Boolean(bad) || (a <= Z && b <= Z))} onClick={gate.ready ? go : gate.act}>{gate.ready ? (r.busy ? "Working…" : mode === "collateral" ? `Withdraw ${c.token.symbol}` : b > Z ? `Borrow ${s}` : `Deposit ${c.token.symbol}`) : gate.label}</button>
      {plan.parts.length > 1 && mode === "borrow" && <p className="hint">This uses {plan.parts.length} offers, with one transaction each.</p>}
      <Steps r={r} /></>}
      {mode === "borrow" && mine.deposited > Z && <button className="more2" onClick={() => to("collateral")}>Withdraw collateral</button>}
      {mode === "loop" && pt && me?.positions.some((p) => p.collateral.toLowerCase() === c.token.address.toLowerCase()) && <button className="more2" onClick={() => to("exit")}>Exit position</button>}
    </div>
  );
}

function Positions({ v, m, now }: { v: Vault; m: Market; now: number }) {
  const { data: me } = useMe(v);
  const r = useRun();
  const [amt, setAmt] = useState<Record<number, string>>({});
  const mine = me?.positions.filter((p) => p.collateral.toLowerCase() === m.collateral.token.address.toLowerCase() && p.maturity === m.maturity) ?? [];
  if (!mine.length || !me) return null;
  const d = v.asset.decimals, s = v.asset.symbol;
  const repay = async (p: Position, all: boolean) => {
    // Repaying early is priced at the loan's rate minus the early exit penalty.
    const rate = p.rate - p.earlyExit, full = presentValue(p.debt, rate, p.maturity, now);
    const pay = all ? full : parse(amt[p.rate] ?? "", d);
    if (pay <= Z) return;
    const debt = all || pay >= full ? p.debt : (p.debt * pay) / full;
    const need = (minOf(pay, full) * BigInt(1002)) / BigInt(1000) + BigInt(1);
    const steps: Run[] = [];
    if (me.ctrlAllowance < need) steps.push({ label: `Approve ${s}`, to: v.asset.address, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [v.controller, need] }) });
    steps.push({ label: debt === p.debt ? "Repay in full" : "Repay", to: v.controller, data: encodeFunctionData({ abi: controllerAbi, functionName: "repay", args: [me.address, p.collateral, p.maturity, p.rate, debt, "0x"] }) });
    if (await r.run(steps)) setAmt({});
  };
  return (
    <div className="card">
      <div className="mhead"><h2>Your loans</h2></div>
      <div className="scroll"><table className="tb stack la"><thead><tr><th>Rate</th><th>To repay today</th><th>Owed at maturity</th><th>Repay</th></tr></thead><tbody>
        {mine.map((p) => <tr key={p.rate}><td>{p.rate / 100}%</td><td data-l="To repay today">{fa(presentValue(p.debt, p.rate - p.earlyExit, p.maturity, now), d, s)}</td><td data-l="At maturity">{fa(p.debt, d, s)}</td><td data-l="Repay"><input inputMode="decimal" aria-label="Repay amount" placeholder="0.00" value={amt[p.rate] ?? ""} onChange={(e) => setAmt({ ...amt, [p.rate]: e.target.value })} /> <button className="sbtn" disabled={r.busy || !amt[p.rate]} onClick={() => repay(p, false)}>Repay</button> <button className="sbtn p" disabled={r.busy} onClick={() => repay(p, true)}>Repay all</button></td></tr>)}
      </tbody></table></div>
      <div style={{ padding: "0 16px 14px" }}><Steps r={r} /></div>
    </div>
  );
}
