"use client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { encodeFunctionData, erc20Abi, formatUnits, isAddressEqual, parseUnits, zeroAddress, type Address } from "viem";
import { fa, Kv, nf, pct, Seg } from "@/components/spine/kit";
import { Steps, TokenIcon, useClient, useGate, useMe, useRun, type Run } from "./app";
import { controllerAbi, health, minOf, owedAtMaturity, presentValue, roomFor, units, type Market, type Vault } from "./core";
import { buyArgs, DEPLOYER, ptMarkets, quote, sellArgs, strategyAbi, strategyFor, type Quote } from "./loop";

const Z = BigInt(0), YEAR = 31_536_000, BUFFER = 200; // stay 2 points under the max LTV, as Spine's app does
const parse = (s: string, d: number) => { try { return parseUnits(s.replace(/,/g, "") || "0", d); } catch { return BigInt(-1); } };
const big = (n: number, d: number) => BigInt(Math.max(0, Math.floor(n * 10 ** Math.min(d, 9)))) * BigInt(10) ** BigInt(Math.max(0, d - 9));
const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 1200);

/** Every PT Pendle trades on Monad. */
export const usePts = () => useQuery({ queryKey: ["pt-markets"], staleTime: 300_000, queryFn: ptMarkets }).data ?? {};
/** Pendle's market for this collateral, if it is a PT that can still be traded. */
export function usePt(m?: Market) {
  const q = useQuery({ queryKey: ["pt-markets"], staleTime: 300_000, queryFn: ptMarkets });
  const pt = m && q.data?.[m.collateral.token.address.toLowerCase()];
  return pt && pt.expiry > Date.now() / 1000 ? pt : undefined;
}
function useStrategy(v: Vault, me?: Address) {
  const client = useClient();
  return useQuery({
    queryKey: ["strategy", v.controller, me], staleTime: 30_000,
    queryFn: async () => {
      const s = await strategyFor(v.controller);
      const [code, broker] = await Promise.all([client.getCode({ address: s.address }), me ? client.readContract({ address: v.controller, abi: controllerAbi, functionName: "brokerOf", args: [me] }) : zeroAddress]);
      return { ...s, live: Boolean(code && code !== "0x"), broker: broker as Address };
    },
  });
}
function useLater<T>(x: T, ms = 500) {
  const [y, set] = useState(x);
  useEffect(() => { const t = setTimeout(() => set(x), ms); return () => clearTimeout(t); }, [x, ms]);
  return y;
}
/** A price from Pendle, refreshed while it is on screen because routes go stale in about a minute. */
function useQuote(kind: "buy" | "sell", s: Address | undefined, from: Address, to: Address, amount: bigint, slip: number) {
  const key = useLater(String(amount));
  const q = useQuery({ queryKey: ["pendle", kind, s, from, to, key, slip], enabled: Boolean(s) && BigInt(key) > Z, staleTime: 25_000, refetchInterval: 25_000, retry: 1, queryFn: () => quote(kind, s!, from, to, BigInt(key), slip) });
  return { q: key === String(amount) && amount > Z ? q.data : undefined, last: q.data, error: q.error?.message };
}
const freshEnough = (shown: Quote, now: Quote, slip: number) => { if (now.out * BigInt(10_000) < shown.out * BigInt(10_000 - slip)) throw new Error("The price moved. Check the new numbers and try again"); return now; };

/** Shown until someone creates the vault's strategy, and again if a half-finished run left it with access. */
function Setup({ v, s, r }: { v: Vault; s: ReturnType<typeof useStrategy>; r: ReturnType<typeof useRun> }) {
  const gate = useGate();
  const d = s.data;
  if (!d || r.busy) return null;
  if (!d.live) return <div className="note note-warn">{v.name} does not have Spine&apos;s Multiply contract yet. Anyone can add it once, for gas only.<br /><button className="sbtn" style={{ marginTop: 8 }} onClick={gate.ready ? () => r.run([{ label: "Add Multiply to this vault", to: DEPLOYER, data: d.create }]) : gate.act}>{gate.ready ? "Add Multiply" : gate.label}</button></div>;
  if (isAddressEqual(d.broker, d.address)) return <div className="note note-warn">The last run stopped early, so the Multiply contract can still act on your position.<br /><button className="sbtn" style={{ marginTop: 8 }} onClick={() => r.run([access(v, zeroAddress)])}>Remove access</button></div>;
  return null;
}
const access = (v: Vault, to: Address): Run => ({ label: to === zeroAddress ? "Remove access" : "Allow Multiply for this trade", to: v.controller, data: encodeFunctionData({ abi: controllerAbi, functionName: "setBroker", args: [to] }) });
const Slip = ({ slip, set }: { slip: number; set: (n: number) => void }) => <Kv k="Max slippage" v={<Seg value={String(slip)} onChange={(x) => set(Number(x))} options={[["10", "0.1%"], ["50", "0.5%"], ["100", "1%"]]} />} />;

export function Multiply({ v, m, now }: { v: Vault; m: Market; now: number }) {
  const c = m.collateral, t = c.token, d = v.asset.decimals, sym = v.asset.symbol;
  const pt = usePt(m), client = useClient(), gate = useGate(), r = useRun();
  const { data: me } = useMe(v);
  const s = useStrategy(v, me?.address), strategy = s.data?.address;
  const [from, setFrom] = useState<"asset" | "pt">("asset");
  const [amt, setAmt] = useState("");
  const [lev, setLev] = useState<number>();
  const [slip, setSlip] = useState(50);
  const offers = m.offers.filter((o) => roomFor(o, now) > Z);
  const [rate, setRate] = useState<number>();
  const offer = offers.find((o) => o.rate === rate) ?? offers[0];
  const mine = me?.collateral[t.address.toLowerCase()] ?? { wallet: Z, deposited: Z, allowance: Z };

  const typed = parse(amt, from === "asset" ? d : t.decimals), wallet = from === "asset" ? me?.asset ?? Z : mine.wallet;
  const ok = typed >= Z && typed <= wallet;
  const own = ok && from === "asset" ? typed : Z, add = ok && from === "pt" ? typed : Z, start = mine.deposited + add;
  const price = c.feed.price && v.debtFeed.price ? c.feed.price / v.debtFeed.price : 0; // one PT in the vault's asset
  const N = (x: bigint) => units(x, d), P = (x: bigint) => units(x, t.decimals);

  // A first price at a typical size sets the limits; the second is for the real swap.
  const probe = useQuote("buy", strategy, v.asset.address, t.address, big((P(start) * price + N(own)) / 2, d), slip);
  const perAsset = probe.last ? P(probe.last.min) / N(probe.last.in) : 0; // PT bought with one asset, at worst
  const years = Math.max(0, m.maturity - now - 60) / YEAR, r0 = (offer?.rate ?? 0) / 10_000, r1 = r0 - (offer?.earlyExit ?? 0) / 10_000;
  const k = (1 + r0 * years) / (1 + r1 * years), L = (c.ltv - BUFFER) / 10_000;
  const debt0 = me && v.debtFeed.price ? health(v, me, c, now).debtUsd / v.debtFeed.price : 0;
  const equity = P(start) + N(own) * perAsset; // everything the user puts in, as PT
  const room = L * equity * price - debt0, per = k - L * perAsset * price;
  const cap = offer ? minOf(roomFor(offer, now), v.available) : Z;
  const maxBorrow = perAsset && price && room > 0 ? Math.min(per > 0 ? room / per : Infinity, N(cap)) : 0;
  const maxLev = equity ? 1 + (maxBorrow * perAsset) / equity : 1;
  const want = Math.min(lev ?? maxLev, maxLev);
  const borrow = perAsset ? big(Math.min(((want - 1) * equity) / perAsset, maxBorrow), d) : Z, swap = borrow > Z ? borrow + own : Z;
  const real = useQuote("buy", strategy, v.asset.address, t.address, swap, slip), q = real.q;

  const total = q ? start + q.min : Z, owed = offer && borrow > Z ? owedAtMaturity(borrow, offer.rate, m.maturity, now) : Z;
  const ltv = q ? (debt0 + N(borrow) * k) / (P(total) * price) : 0;
  // PT valued at what it trades for, not at the oracle, then grown at Pendle's implied yield until it pays out.
  const paid = q ? N(q.in) / P(q.out) : 0, worth = N(own) + P(start) * paid, days = Math.max(1, m.maturity - now) / 86_400;
  const ends = pt ? paid * (1 + pt.implied) ** (Math.max(0, pt.expiry - now) / YEAR) : 0;
  const apr = q && worth && !debt0 ? (((P(start) + P(q.out)) * ends - N(owed)) / worth - 1) * (365 / days) * 100 : undefined;

  const bad = typed < Z ? "Enter a number" : typed > wallet ? `Not enough ${from === "asset" ? sym : t.symbol} in your wallet` : !offer ? "Every offer is full" : v.controllerPaused ? "Borrowing is paused"
    : equity && offer && N(owed) < N(offer.min) && maxLev > 1 ? `The smallest loan is ${fa(offer.min, d, sym)}. ${1 + (N(offer.min) * perAsset) / equity <= maxLev ? "Raise the multiplier" : "Add more to start"}`
    : perAsset && equity && maxLev <= 1.01 ? "No room to borrow more on this position" : probe.error ?? real.error ?? "";
  const go = async () => {
    if (!me || !offer || !q || !pt || !strategy) return;
    const allowed = await client.readContract({ address: v.asset.address, abi: erc20Abi, functionName: "allowance", args: [me.address, strategy] }).catch(() => Z);
    const steps: Run[] = [];
    if (add > Z) {
      if (mine.allowance < add) steps.push({ label: `Approve ${t.symbol}`, to: t.address, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [v.controller, add] }) });
      steps.push({ label: `Deposit ${t.symbol}`, to: v.controller, data: encodeFunctionData({ abi: controllerAbi, functionName: "depositCollateral", args: [me.address, t.address, add] }) });
    }
    if (allowed < swap) steps.push({ label: `Approve ${sym}`, to: v.asset.address, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [strategy, swap] }) });
    steps.push(access(v, strategy), {
      label: `Multiply to ${nf(want)}x`, to: strategy, data: async () => {
        const f = freshEnough(q, await quote("buy", strategy, v.asset.address, t.address, swap, slip), slip), a = buyArgs(f);
        return encodeFunctionData({ abi: strategyAbi, functionName: "openBorrowStrategy", args: [m.maturity, offer.rate, borrow, pt.address, f.min, a.input, a.guess, deadline()] });
      },
    }, access(v, zeroAddress));
    if (await r.run(steps)) { setAmt(""); setLev(undefined); }
  };
  const tok = from === "asset" ? v.asset : t;
  return (
    <>
      <Setup v={v} s={s} r={r} />
      <div className="amt"><div className="t"><span>Start with</span><span className="pickt">{([["asset", v.asset], ["pt", t]] as const).map(([k2, x]) => <button key={k2} className={from === k2 ? "on" : ""} onClick={() => { setFrom(k2); setAmt(""); setLev(undefined); }}><TokenIcon t={x} z={18} />{k2 === "pt" ? "PT" : x.symbol}</button>)}</span></div><input id="loop" inputMode="decimal" placeholder="0.00" value={amt} onChange={(e) => setAmt(e.target.value)} aria-label="Starting amount" /><div className="cap"><span>Wallet<b>{fa(wallet, tok.decimals, tok.symbol)}</b></span><button className="max" onClick={() => setAmt(formatUnits(wallet, tok.decimals))}>Max</button></div></div>
      {mine.deposited > Z && <Kv k="Already deposited" v={fa(mine.deposited, t.decimals, t.symbol)} />}
      {offers.length > 1 && <Kv k="Borrow rate" v={<select className="input" style={{ width: "auto" }} aria-label="Borrow rate" value={offer?.rate} onChange={(e) => setRate(Number(e.target.value))}>{offers.map((o) => <option key={o.rate} value={o.rate}>{o.rate / 100}%</option>)}</select>} />}
      <div className="lev"><div><span>Multiplier</span><b>{nf(want)}x</b></div><input type="range" aria-label="Multiplier" min={1} max={Math.max(1.01, maxLev)} step={0.01} value={want} disabled={maxLev <= 1.01} onChange={(e) => setLev(Number(e.target.value))} /><div className="mute"><span>1x</span><button onClick={() => setLev(undefined)}>Max {nf(maxLev)}x</button></div></div>
      <Kv k="Borrow" v={borrow > Z ? fa(borrow, d, sym) : "—"} />
      <Kv k="Total collateral" v={q ? fa(total, t.decimals, t.symbol) : "—"} />
      <Kv k="Owed at maturity" v={owed > Z ? fa(owed, d, sym) : "—"} />
      <Kv k="LTV" v={q ? `${pct(ltv, 1)} of ${c.ltv / 100}% max` : "—"} />
      <Kv k="Liquidation if PT falls" v={q && ltv ? pct(Math.max(0, 1 - ltv / (c.lltv / 10_000)), 1) : "—"} />
      <Kv k="Estimated yearly return" v={apr !== undefined ? <b className={apr < 0 ? "red" : "green"}>{nf(apr, 1)}%</b> : "—"} />
      <Slip slip={slip} set={setSlip} />
      <div className="err">{(amt || equity > 0) && bad}</div>
      <button className="go" disabled={gate.ready && (r.busy || !me || !s.data?.live || Boolean(bad) || !q || ltv > c.ltv / 10_000 || want <= 1.01)} onClick={gate.ready ? go : gate.act}>{!gate.ready ? gate.label : r.busy ? "Working…" : equity && swap > Z && !q && !bad ? "Getting a price…" : `Multiply ${nf(want)}x`}</button>
      {apr !== undefined && <p className="hint">The return is after swap costs and assumes you hold to maturity. It is lower if you exit early.</p>}
      <Steps r={r} />
    </>
  );
}

export function Exit({ v, m, now }: { v: Vault; m: Market; now: number }) {
  const c = m.collateral, t = c.token, d = v.asset.decimals, sym = v.asset.symbol;
  const pt = usePt(m), client = useClient(), gate = useGate(), r = useRun();
  const { data: me } = useMe(v);
  const s = useStrategy(v, me?.address), strategy = s.data?.address;
  const [part, setPart] = useState(100);
  const [get, setGet] = useState<"asset" | "pt">("asset");
  const [slip, setSlip] = useState(50);
  const [pick, setPick] = useState("");
  const all = me?.positions.filter((p) => p.collateral.toLowerCase() === t.address.toLowerCase()) ?? [];
  const id = (p: (typeof all)[number]) => `${p.maturity}-${p.rate}`;
  const p = all.find((x) => id(x) === pick) ?? all.find((x) => x.maturity === m.maturity) ?? all[0];
  const held = me?.collateral[t.address.toLowerCase()]?.deposited ?? Z;
  const price = c.feed.price && v.debtFeed.price ? c.feed.price / v.debtFeed.price : 0;
  const debt = p ? (p.debt * BigInt(part)) / BigInt(100) : Z;
  const due = p ? presentValue(debt, p.rate - p.earlyExit, p.maturity, now) : Z;
  // The controller's own fee comes on top, and interest keeps running until the transaction lands.
  const pay = (due * BigInt(10_000 + v.ctrlMgtFee.bps + 1)) / BigInt(10_000) + BigInt(1);
  const everything = part === 100 && get === "asset" && all.length === 1;
  const guess = price && p ? minOf(everything ? held : big((units(pay, d) / price) * (1 + slip / 10_000 + 0.003), t.decimals), held) : Z;
  const first = useQuote("sell", strategy, t.address, v.asset.address, guess, slip);
  const need = everything ? held : first.last ? (pay * first.last.in * BigInt(10_020)) / (first.last.min * BigInt(10_000)) + BigInt(1) : Z;
  const sell = minOf(need, held);
  const final = useQuote("sell", strategy, t.address, v.asset.address, sell, slip), q = everything ? first.q : final.q;
  const left = held - sell;
  const rest = me && p ? health(v, { ...me, positions: me.positions.map((x) => (x === p ? { ...x, debt: x.debt - debt } : x)) }, c, now, Z, -sell) : undefined;
  const bad = !p ? "" : need > held ? "Not enough collateral to pay this off" : q && q.min < pay ? "The sale would not cover the loan. Allow more slippage or close less" : rest && rest.debt > Z && rest.ltv > c.ltv / 10_000 ? "What is left would be over the max LTV" : v.controllerPaused ? "Repaying is paused" : first.error ?? final.error ?? "";
  const go = async () => {
    if (!me || !p || !q || !pt || !strategy) return;
    const allowed = await client.readContract({ address: t.address, abi: erc20Abi, functionName: "allowance", args: [me.address, strategy] }).catch(() => Z);
    const steps: Run[] = [];
    if (allowed < sell) steps.push({ label: `Approve ${t.symbol}`, to: t.address, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [strategy, sell] }) });
    steps.push(access(v, strategy), {
      label: part === 100 ? "Exit" : `Close ${part}%`, to: strategy, data: async () => {
        const f = freshEnough(q, await quote("sell", strategy, t.address, v.asset.address, sell, slip), slip);
        if (f.min < pay) throw new Error("The sale would no longer cover the loan. Check the new numbers and try again");
        return encodeFunctionData({ abi: strategyAbi, functionName: "closeBorrowStrategy", args: [p.maturity, p.rate, debt, sell, pt.address, sellArgs(f), Z, deadline()] });
      },
    });
    if (part === 100 && all.length === 1 && left > Z) steps.push({ label: `Withdraw ${t.symbol}`, to: v.controller, data: encodeFunctionData({ abi: controllerAbi, functionName: "withdrawCollateral", args: [me.address, t.address, left] }) });
    steps.push(access(v, zeroAddress));
    if (await r.run(steps)) setPart(100);
  };
  if (gate.ready && me && !p && !r.steps.length) return <p className="hint">You have no loan against {t.symbol} to exit.</p>;
  return (
    <>
      <Setup v={v} s={s} r={r} />
      {all.length > 1 && <Kv k="Loan" v={<select className="input" style={{ width: "auto" }} aria-label="Loan" value={p && id(p)} onChange={(e) => setPick(e.target.value)}>{all.map((x) => <option key={id(x)} value={id(x)}>{x.rate / 100}% · {fa(x.debt, d, sym)}</option>)}</select>} />}
      <div className="lev"><div><span>Close</span><b>{part}%</b></div><input type="range" aria-label="Share to close" min={1} max={100} value={part} onChange={(e) => setPart(Number(e.target.value))} /><div className="mute">{[25, 50, 75, 100].map((n) => <button key={n} onClick={() => setPart(n)}>{n}%</button>)}</div></div>
      {part === 100 && all.length === 1 && <Kv k="Receive" v={<Seg value={get} onChange={setGet} options={[["asset", sym], ["pt", "PT"]]} />} />}
      <Kv k="Loan repaid" v={due > Z ? fa(due, d, sym) : "—"} />
      <Kv k="Collateral sold" v={q ? fa(sell, t.decimals, t.symbol) : "—"} />
      <Kv k="You receive at least" v={q && q.min > pay ? fa(q.min - pay, d, sym) : "—"} />
      {part === 100 && all.length === 1 && left > Z && q && <Kv k="Collateral returned" v={fa(left, t.decimals, t.symbol)} />}
      {rest && rest.debt > Z && <Kv k="LTV after" v={pct(rest.ltv, 1)} />}
      <Slip slip={slip} set={setSlip} />
      <div className="err">{bad}</div>
      <button className="go" disabled={gate.ready && (r.busy || !p || !q || !s.data?.live || Boolean(bad))} onClick={gate.ready ? go : gate.act}>{!gate.ready ? gate.label : r.busy ? "Working…" : p && !q && !bad ? "Getting a price…" : part === 100 ? "Exit position" : `Close ${part}%`}</button>
      <Steps r={r} />
    </>
  );
}
