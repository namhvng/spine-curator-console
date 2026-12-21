"use client";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type { Address } from "viem";
import { encodeFunctionData, formatUnits, parseUnits } from "viem";
import { morphoAbi } from "@/lib/abis/morphoAbi";
import { erc20Abi } from "@/lib/abis/erc20Abi";
import { ADDR, EXPLORER } from "@/lib/config";
import { useBorrowPosition, useMarket } from "@/lib/useLending";
import { lif, maxLtv, type MarketDetail } from "@/lib/user";
import { useStore } from "@/lib/store";
import { useTxFlow, type Step } from "@/lib/useTxFlow";
import { Box, Empty, fa, fmt, fmtP, Ic, isStable, Kv, lp, parseAmt, pct, Seg, shortAddr, Stats, Tabs, Tk, tok, usd } from "@/components/spine/kit";
import { Back, TxSteps, useWalletGate } from "@/components/spine/bits";
import { RateCurve } from "@/components/spine/RateCurve";
import { LineChart } from "@/components/spine/LineChart";
import { ActivityTable } from "@/components/spine/Activity";
import { AlertsCard } from "@/components/spine/AlertsCard";
import { ago, useApi, type ApiEvent } from "@/lib/api";
import { useAccount } from "wagmi";

export default function MarketPage() {
  const { id } = useParams<{ id: string }>();
  const { data: m, isLoading, error } = useMarket(id);
  const addUserMarket = useStore((s) => s.addUserMarket);
  useEffect(() => {
    if (m) addUserMarket(m.id);
  }, [m, addUserMarket]);
  if (!m)
    return (
      <section className="page wrap">
        <Back href="/borrow">Borrow markets</Back>
        <div className="card">
          <Empty>
            <b>{isLoading ? "Loading market…" : "Market not found"}</b>
            {error ? (error as Error).message : isLoading ? "Reading from RISE" : "Check the Morpho market ID."}
          </Empty>
        </div>
      </section>
    );
  return <MarketView m={m} />;
}

const numStr = (x: number, d: number) => (x > 0 ? x.toFixed(Math.min(d, 8)).replace(/\.?0+$/, "") : "0");

// ---- position math, in plain numbers (token units) ----
type Pos = { c: number; d: number };
const ltvOf = (p: Pos, price: number) => (p.c > 0 && price > 0 ? p.d / (p.c * price) : p.d > 0 ? Infinity : 0);
const hfOf = (p: Pos, price: number, lltv: number) => (p.d > 0 ? (p.c * price * lltv) / p.d : Infinity);
const hfTxt = (h: number) => (h === Infinity ? "∞" : h > 99 ? ">99" : h.toFixed(2));
const hfCls = (h: number) => (h < 1 ? "red" : h < 1.1 ? "amber" : "green");
const ar = (a: string, b: string) => (a === b ? a : `${a} → ${b}`);

function MarketView({ m }: { m: MarketDetail }) {
  const L = m.loan, C = m.collateral;
  const lltv = Number(m.params.lltv) / 1e18;
  const price = m.price ?? 0;
  const loanUsd = isStable(L.symbol) ? 1 : undefined;
  const $L = (x: number) => (loanUsd ? usd(x * loanUsd) : `${fmt(x)} ${L.symbol}`);
  const { data: pos } = useBorrowPosition(m);
  const p0: Pos = { c: tok(pos?.collateral, C.decimals), d: tok(pos?.borrowAssets, L.decimals) };
  const h0 = hfOf(p0, price, lltv);
  const router = useRouter();
  const { address } = useAccount();
  const [perf, setPerf] = useState<"b" | "s" | "u" | "curve">("b");
  const [ptab, setPtab] = useState<"bor" | "sup" | "act">("bor");
  const hist = useApi<{ points: { ts: string; borrow_apy: number; supply_apy: number; utilization: number }[] }>(`/api/market/${m.id}/history?days=90`, 120_000);
  const positions = useApi<{ borrowers: { account: string; collateral: string; debt: string; hf: number | null }[]; suppliers: { account: string; assets: string; isVault: boolean; vault?: string }[] }>(ptab !== "act" ? `/api/market/${m.id}/positions` : undefined);
  const activity = useApi<{ events: ApiEvent[] }>(ptab === "act" ? `/api/market/${m.id}/activity?limit=50` : undefined);
  const mine = useApi<{ events: ApiEvent[] }>(address ? `/api/market/${m.id}/activity?account=${address}&limit=5` : undefined);

  return (
    <section className="page wrap">
      <Back href="/borrow">Borrow markets</Back>
      <div className="dh">
        <div className="l">
          <span className="ics">
            <Ic s={C.symbol} z={40} />
            <Ic s={L.symbol} z={40} />
          </span>
          <div>
            <h1>
              {C.symbol} <span className="tk">/ {L.symbol}</span>
            </h1>
            <div className="meta">
              <span className="badge">◆ RISE</span>
              Borrow {L.symbol} against {C.symbol} · Max LTV {lp(maxLtv(m.params.lltv))} · LLTV {lp(lltv)}
            </div>
          </div>
        </div>
        <div className="r">
          Borrow APY<b>{pct(m.borrowApy)}</b>Variable · adaptive curve
        </div>
      </div>

      <div className="split">
        <div>
          <div className="card">
            <div className="ch-h">
              <div>
                <h2>Market performance</h2>
                <p>Borrow rate, supply rate, utilization and the rate curve</p>
              </div>
              <Seg value={perf} onChange={setPerf} options={[["b", "Borrow APY"], ["s", "Supply APY"], ["u", "Utilization"], ["curve", "Rate curve"]]} />
            </div>
            <Stats
              items={[
                ["Total supply", $L(tok(m.totalSupplyAssets, L.decimals)), fa(m.totalSupplyAssets, L.decimals, L.symbol)],
                ["Total borrow", $L(tok(m.totalBorrowAssets, L.decimals)), `${fa(m.liquidity, L.decimals, L.symbol)} free`],
                ["Utilization", pct(m.utilization), `Supply APY ${pct(m.supplyApy)}`],
                ["Oracle price", `${fmtP(price)} ${L.symbol}`, `per ${C.symbol}${loanUsd ? ` · ${usd(price * loanUsd)}` : ""}`],
              ]}
            />
            <div className="chart">
              <div className="lab">{{ b: "Borrow APY", s: "Supply APY", u: "Utilization", curve: "Rate curve: borrow and supply APY against utilization" }[perf]}</div>
              {perf === "curve" ? (
                <RateCurve rateAtTarget={m.rateAtTargetApr} utilization={m.utilization} fee={Number(m.fee) / 1e18} />
              ) : (
                <LineChart
                  points={(hist.data?.points ?? []).map((p) => ({ t: Number(p.ts), v: Number(perf === "b" ? p.borrow_apy : perf === "s" ? p.supply_apy : p.utilization) }))}
                  format={(v) => pct(v)}
                  zero
                  empty={hist.unavailable ? "History appears once the site's database is connected" : undefined}
                />
              )}
            </div>
          </div>

          <div className="card">
            <div className="ch-h" style={{ border: 0, paddingBottom: 6 }}>
              <div>
                <h2>Positions</h2>
                <p>Borrowers, their health, and who supplies the liquidity</p>
              </div>
              {positions.data && <span className="badge">{positions.data.borrowers.length} borrower{positions.data.borrowers.length === 1 ? "" : "s"}</span>}
            </div>
            <Tabs value={ptab} onChange={setPtab} options={[["bor", "Borrowers"], ["sup", "Suppliers"], ["act", "Activity"]]} />
            <div className="scroll">
              {ptab === "act" ? (
                <ActivityTable events={activity.data?.events} unavailable={activity.unavailable} unit={(e) => (e.kind.includes("collateral") ? { decimals: C.decimals, symbol: C.symbol } : { decimals: L.decimals, symbol: L.symbol })} empty="Supplies, borrows, repayments and liquidations show up here." />
              ) : positions.unavailable ? (
                <Empty><b>Positions aren&apos;t connected yet.</b>They appear once the site&apos;s database is set up.</Empty>
              ) : !positions.data ? (
                <Empty><b>Loading…</b></Empty>
              ) : ptab === "bor" ? (
                positions.data.borrowers.length ? (
                  <table className="tb stack">
                    <thead><tr>{["Account", "Collateral", "Debt", "LTV", "Health", "Liq. price"].map((h) => <th key={h}>{h}</th>)}</tr></thead>
                    <tbody>
                      {positions.data.borrowers.map((b) => {
                        const c = tok(BigInt(b.collateral), C.decimals), d = tok(BigInt(b.debt), L.decimals);
                        const hf = b.hf ?? Infinity;
                        return (
                          <tr key={b.account}>
                            <td data-l="Account"><code>{shortAddr(b.account)}</code>{address && b.account === address.toLowerCase() && <> <span className="tag v">you</span></>}</td>
                            <td data-l="Collateral">{fmt(c)} {C.symbol}</td>
                            <td data-l="Debt">{fmt(d)} {L.symbol}</td>
                            <td data-l="LTV">{pct(ltvOf({ c, d }, price), 1)}</td>
                            <td data-l="Health" className={hfCls(hf)}>{hfTxt(hf)}</td>
                            <td data-l="Liq. price">{d > 0 && c > 0 ? `${fmtP(d / (c * lltv))}` : "—"}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : <Empty><b>No borrowers yet.</b>Open a position on the right.</Empty>
              ) : positions.data.suppliers.length ? (
                <table className="tb stack">
                  <thead><tr>{["Supplier", "Supplied", "Share", "Can withdraw now"].map((h) => <th key={h}>{h}</th>)}</tr></thead>
                  <tbody>
                    {positions.data.suppliers.map((x) => {
                      const amt = tok(BigInt(x.assets), L.decimals), tot = tok(m.totalSupplyAssets, L.decimals), free = tok(m.liquidity, L.decimals);
                      return (
                        <tr key={x.account} className={x.vault ? "lnk" : ""} onClick={() => x.vault && router.push(`/vault/${x.vault}`)}>
                          <td data-l="Supplier"><code>{shortAddr(x.vault ?? x.account)}</code>{x.isVault && <> <span className="tag v">vault</span></>}</td>
                          <td data-l="Supplied">{fmt(amt)} {L.symbol}</td>
                          <td data-l="Share">{pct(tot ? amt / tot : 0, 1)}</td>
                          <td data-l="Can withdraw now">{fmt(Math.min(amt, free))} {L.symbol}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : <Empty><b>No suppliers.</b>A vault supplies this market once it has a cap and deposits.</Empty>}
            </div>
          </div>

          <div className="card">
            <div className="cfg">
              <h3>Market details</h3>
              <Box l="Loan asset"><Tk s={L.symbol} /></Box>
              <Box l="Collateral asset"><Tk s={C.symbol} /></Box>
              <Box l="Oracle price">1 {C.symbol} = {fmtP(price)} {L.symbol}</Box>
              <Box l="Max LTV">{lp(maxLtv(m.params.lltv))}</Box>
              <Box l="LLTV">{lp(lltv)}</Box>
              <Box l="Liquidation bonus">{pct(lif(m.params.lltv) - 1)}</Box>
              <Box l="Rate model">Adaptive curve · target 90% · 4×</Box>
              <Box l="Rate at target">{pct(m.rateAtTargetApr)} APR</Box>
              <Box l="Protocol fee">{lp(Number(m.fee) / 1e18)}</Box>
              <Box l="Market ID"><code>{shortAddr(m.id)}</code> <button className="cp" aria-label="Copy market ID" onClick={() => navigator.clipboard.writeText(m.id)}>⧉</button></Box>
              <Box l="Oracle"><a href={`${EXPLORER}/address/${m.params.oracle}`} target="_blank" rel="noreferrer"><code>{shortAddr(m.params.oracle)}</code></a></Box>
              <Box l="Liquidation">Below health factor 1.00</Box>
            </div>
          </div>
        </div>

        <aside>
          <BorrowPanel m={m} />
          <AlertsCard />
          <div className="card posc">
            <div className="ph2">
              <h2>Your position</h2>
              {p0.c || p0.d ? <span className={`tag ${h0 < 1 ? "r" : h0 < 1.1 ? "a" : "g"}`}>{h0 < 1 ? "Liquidatable" : h0 < 1.1 ? "At risk" : "Healthy"}</span> : <span className="badge">No position</span>}
            </div>
            <Kv k="Collateral" v={`${fmt(p0.c)} ${C.symbol}`} />
            <Kv k="Collateral value" v={$L(p0.c * price)} />
            <Kv k="Debt" v={`${fmt(p0.d)} ${L.symbol}`} />
            <Kv k="LTV" v={`${pct(ltvOf(p0, price), 2)} of ${lp(lltv)}`} />
            <Kv k="Health factor" v={<span className={hfCls(h0)}>{hfTxt(h0)}</span>} />
            <Kv k="Liquidation price" v={p0.d > 0 && p0.c > 0 ? `${fmtP(p0.d / (p0.c * lltv))} ${L.symbol}` : "—"} />
            {mine.data && mine.data.events.length > 0 && (
              <>
                <div className="imp" style={{ padding: "4px 16px 0" }}>Your activity</div>
                {mine.data.events.map((e) => {
                  const coll = e.kind.includes("collateral");
                  const label = { supply_collateral: "Added collateral", withdraw_collateral: "Removed collateral", borrow: "Borrowed", repay: "Repaid", liquidate: "Liquidated", supply: "Supplied", withdraw: "Withdrew" }[e.kind] ?? e.kind;
                  return <Kv key={`${e.tx}-${e.log_index}`} k={`${label} · ${ago(e.ts)}`} v={e.assets ? `${fmt(tok(BigInt(e.assets), coll ? C.decimals : L.decimals))} ${coll ? C.symbol : L.symbol}` : "—"} />;
                })}
              </>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}

function useAmount(raw: string, decimals: number) {
  const n = parseAmt(raw);
  const v = useMemo(() => {
    if (!(n > 0)) return BigInt(0);
    try {
      return parseUnits(n.toFixed(Math.min(decimals, 12)), decimals);
    } catch {
      return BigInt(0);
    }
  }, [n, decimals]);
  return { n: n > 0 ? n : 0, v, bad: raw.trim() !== "" && !(n > 0) };
}

function BorrowPanel({ m }: { m: MarketDetail }) {
  const [mode, setMode] = useState<"borrow" | "repay">("borrow");
  const [rc, setRc] = useState(""), [rb, setRb] = useState(""), [rr, setRr] = useState(""), [rw, setRw] = useState("");
  const gate = useWalletGate();
  const flow = useTxFlow();
  const { data: pos } = useBorrowPosition(m);
  const L = m.loan, C = m.collateral;
  const lltv = Number(m.params.lltv) / 1e18;
  const mx = maxLtv(m.params.lltv);
  const price = m.price ?? 0;
  const liq = tok(m.liquidity, L.decimals);
  const c0 = tok(pos?.collateral, C.decimals), d0 = tok(pos?.borrowAssets, L.decimals);
  const bor = mode === "borrow";

  const ac = useAmount(rc, C.decimals), ab = useAmount(rb, L.decimals), ar_ = useAmount(rr, L.decimals), aw = useAmount(rw, C.decimals);
  const repayAll = d0 > 0 && ar_.n >= d0 * 0.9999;
  const c1 = bor ? c0 + ac.n : c0 - aw.n;
  const d1 = bor ? d0 + ab.n : repayAll ? 0 : Math.max(0, d0 - ar_.n);
  const canBorrow = Math.max(0, Math.min(liq, (c0 + ac.n) * price * mx - d0));
  const withdrawable = Math.max(0, c0 - (d1 > 1e-12 && price > 0 ? d1 / (price * mx) : 0));
  const p0 = { c: c0, d: d0 }, p1 = { c: Math.max(0, c1), d: d1 };
  const h0 = hfOf(p0, price, lltv), h1 = hfOf(p1, price, lltv);
  const wallet = gate.ready && pos;

  let err = "";
  if (ac.bad || ab.bad || ar_.bad || aw.bad) err = "Enter a number, such as 250k or 1.5m";
  else if (!price) err = "The oracle returned no price";
  else if (bor) {
    if (wallet && ac.v > pos.collateralBalance) err = `Your wallet holds ${fa(pos.collateralBalance, C.decimals, C.symbol)}`;
    else if (ab.n > liq) err = `Not enough liquidity: ${fmt(liq)} ${L.symbol} available`;
    else if (ab.n > 0 && ltvOf(p1, price) > mx + 1e-9) err = `Above Max LTV (${lp(mx)}): you can borrow ${fmt(canBorrow)} ${L.symbol}`;
  } else {
    if (ar_.n > d0 * 1.0001 + 1e-9) err = `Your debt is ${fmt(d0)} ${L.symbol}`;
    else if (wallet && ar_.v > pos.loanBalance) err = `Your wallet holds ${fa(pos.loanBalance, L.decimals, L.symbol)}`;
    else if (aw.n > c0 + 1e-12) err = `You have ${fmt(c0)} ${C.symbol} deposited`;
    else if (aw.n > 0 && d1 > 0 && ltvOf(p1, price) > mx + 1e-9) err = `Withdrawing that much would pass Max LTV: up to ${fmt(withdrawable)} ${C.symbol}`;
  }
  const nothing = bor ? !(ac.v > BigInt(0) || ab.v > BigInt(0)) : !(ar_.v > BigInt(0) || aw.v > BigInt(0));

  const go = async () => {
    if (!gate.ready) return gate.act();
    const me = gate.address as Address;
    const mp = m.params;
    const steps: Step[] = [];
    if (bor) {
      if (ac.v > BigInt(0)) {
        if ((pos?.collateralAllowance ?? BigInt(0)) < ac.v) steps.push({ label: `Approve ${C.symbol}`, to: C.address, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [ADDR.morpho, ac.v] }) });
        steps.push({ label: `Supply ${fmt(ac.n)} ${C.symbol} as collateral`, to: ADDR.morpho, data: encodeFunctionData({ abi: morphoAbi, functionName: "supplyCollateral", args: [mp, ac.v, me, "0x"] }) });
      }
      if (ab.v > BigInt(0)) steps.push({ label: `Borrow ${fmt(ab.n)} ${L.symbol}`, to: ADDR.morpho, data: encodeFunctionData({ abi: morphoAbi, functionName: "borrow", args: [mp, ab.v, BigInt(0), me, me] }) });
    } else {
      if (ar_.v > BigInt(0)) {
        // A full repay goes by shares so no dust is left; interest accrues until it lands, so approve a little extra.
        const need = repayAll ? (pos!.borrowAssets * BigInt(1001)) / BigInt(1000) + BigInt(1) : ar_.v;
        if ((pos?.loanAllowance ?? BigInt(0)) < need) steps.push({ label: `Approve ${L.symbol}`, to: L.address, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [ADDR.morpho, repayAll ? need : ar_.v] }) });
        steps.push(
          repayAll
            ? { label: `Repay all debt`, to: ADDR.morpho, data: encodeFunctionData({ abi: morphoAbi, functionName: "repay", args: [mp, BigInt(0), pos!.borrowShares, me, "0x"] }) }
            : { label: `Repay ${fmt(ar_.n)} ${L.symbol}`, to: ADDR.morpho, data: encodeFunctionData({ abi: morphoAbi, functionName: "repay", args: [mp, ar_.v, BigInt(0), me, "0x"] }) },
        );
      }
      if (aw.v > BigInt(0)) {
        const all = aw.n >= c0 * 0.999999 && pos;
        steps.push({ label: `Withdraw ${fmt(aw.n)} ${C.symbol}`, to: ADDR.morpho, data: encodeFunctionData({ abi: morphoAbi, functionName: "withdrawCollateral", args: [mp, all ? pos.collateral : aw.v, me, me] }) });
      }
    }
    if (await flow.run(steps)) {
      setRc(""); setRb(""); setRr(""); setRw("");
    }
  };

  const rows: [string, React.ReactNode][] = [
    ["Collateral", `${ar(fmt(c0), fmt(Math.max(0, c1)))} ${C.symbol}`],
    ["Debt", `${ar(fmt(d0), fmt(d1))} ${L.symbol}`],
    ["LTV", <span key="l" className={h1 < 1 ? "red" : ltvOf(p1, price) > mx ? "amber" : ""}>{ar(pct(ltvOf(p0, price), 1), pct(ltvOf(p1, price), 1))}</span>],
    ["Health factor", <span key="h" className={hfCls(h1)}>{ar(hfTxt(h0), hfTxt(h1))}</span>],
    ["Liquidation price", d1 > 0 && c1 > 0 ? `${fmtP(d1 / (c1 * lltv))} ${L.symbol} per ${C.symbol}` : "—"],
    ["Borrow APY", <span key="b" className="vio">{pct(m.borrowApy)}</span>],
  ];
  const label = !gate.ready ? gate.label : flow.busy ? "Confirm in wallet…" : bor ? (ac.v > BigInt(0) && ab.v === BigInt(0) ? `Supply ${C.symbol}` : `Borrow ${L.symbol}`) : aw.v > BigInt(0) && ar_.v === BigInt(0) ? `Withdraw ${C.symbol}` : `Repay ${L.symbol}`;
  const disabled = flow.busy || (gate.ready && (nothing || !!err));

  const Amt = ({ lab, sym, val, set, cap, max }: { lab: string; sym: string; val: string; set: (s: string) => void; cap?: [string, string]; max?: () => void }) => (
    <div className="amt">
      <div className="t"><span>{lab}</span><span><Tk s={sym} /></span></div>
      <input value={val} onChange={(e) => set(e.target.value)} inputMode="decimal" placeholder="0.00" autoComplete="off" aria-label={lab} />
      {cap ? (
        <div className="cap"><span>{cap[0]}<b>{cap[1]}</b></span>{max && <button className="max" onClick={max}>⇡ Max</button>}</div>
      ) : (
        <div className="usd">≈ {isStable(L.symbol) ? usd((sym === C.symbol ? parseAmt(val) * price : parseAmt(val)) || 0) : "—"}</div>
      )}
    </div>
  );

  return (
    <div className="card panel">
      <Seg value={mode} onChange={(v) => { setMode(v); flow.reset(); }} options={[["borrow", "Borrow"], ["repay", "Repay"]]} />
      {bor ? (
        <>
          {Amt({ lab: "Collateral to add", sym: C.symbol, val: rc, set: setRc })}
          {Amt({ lab: "Borrow amount", sym: L.symbol, val: rb, set: setRb, cap: ["Can borrow", `${fmt(canBorrow)} ${L.symbol}`], max: () => setRb(numStr(canBorrow * 0.999999, L.decimals)) })}
        </>
      ) : (
        <>
          {Amt({ lab: "Repay amount", sym: L.symbol, val: rr, set: setRr, cap: ["Debt", `${fmt(d0)} ${L.symbol}`], max: () => setRr(pos ? formatUnits(pos.borrowAssets, L.decimals) : "") })}
          {Amt({ lab: "Withdraw collateral", sym: C.symbol, val: rw, set: setRw, cap: ["Withdrawable", `${fmt(withdrawable)} ${C.symbol}`], max: () => setRw(d1 > 1e-12 ? numStr(withdrawable * 0.999999, C.decimals) : pos ? formatUnits(pos.collateral, C.decimals) : "") })}
        </>
      )}
      <div className="err">{err}</div>
      <div className="imp">Position impact</div>
      {rows.map(([k, v]) => <Kv key={k} k={k} v={v} />)}
      <button className="go" disabled={disabled} onClick={go}>{label}</button>
      <TxSteps steps={flow.steps} state={flow.state} error={flow.error} />
      <p className="mute" style={{ fontSize: 12, margin: "10px 0 0" }}>
        {gate.ready ? `Acting as ${shortAddr(gate.address)}. Borrowing is limited to Max LTV, ${lp(lltv - mx)} under LLTV.` : "Connect a wallet on RISE to borrow or repay."}
      </p>
    </div>
  );
}

