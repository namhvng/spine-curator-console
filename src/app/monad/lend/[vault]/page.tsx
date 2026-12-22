"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { use, useState } from "react";
import { encodeFunctionData, erc20Abi, formatUnits, parseUnits } from "viem";
import { LineChart } from "@/components/spine/LineChart";
import { Empty, fa, fmt, Kv, Meter, nf, Seg, Stats, tok, usd } from "@/components/spine/kit";
import { Addr, Curator, indexer, Loading, Net, Steps, TokenIcon, useGate, useHistory, useMe, useRun, useVault } from "@/monad/app";
import { ApyValue, useNetApy } from "@/monad/apy";
import { EXPLORER, short, vaultAbi, type Vault } from "@/monad/core";

export default function Lend({ params }: { params: Promise<{ vault: string }> }) {
  const { vault } = use(params);
  const q = useVault(vault);
  const [view, setView] = useState<"apy" | "price" | "deposits">("apy");
  const hist = useHistory(vault);
  const v = q.data;
  const net = useNetApy(v ? [v] : []);
  const lends = useQuery({ queryKey: ["lends", vault], queryFn: () => indexer<Record<"deposits" | "withdraws", { owner: string; assets: string; blockTimestamp: string; transactionHash: string }[]>>("lends", vault) });
  if (!v) return <Loading q={q} what="vault" />;
  const d = v.asset.decimals, s = v.asset.symbol;
  const rows = hist.data ?? [];
  const share = (x: bigint) => (v.totalAssets > BigInt(0) ? Number(x) / Number(v.totalAssets) : 0);
  const routed = v.subVaults.reduce((t, x) => t + x.assets, BigInt(0));
  const loose = v.available > routed ? v.available - routed : BigInt(0);
  const tx = [...(lends.data?.deposits ?? []).map((x) => ({ ...x, k: "Deposit" })), ...(lends.data?.withdraws ?? []).map((x) => ({ ...x, k: "Withdraw" }))].sort((a, b) => Number(b.blockTimestamp) - Number(a.blockTimestamp)).slice(0, 12);
  return (
    <section className="page wrap">
      <Link className="back" href="/monad">← Lending markets</Link>
      <div className="dh"><div className="l"><TokenIcon t={v.asset} z={44} /><div><h1>{v.name} <span className="tk">{v.symbol}</span></h1><div className="meta"><Curator v={v} /> <Addr a={v.address} />{v.paused && <span className="tag r">Paused</span>}</div></div></div><Net /></div>
      <div className="split">
        <div className="mgap">
          <div className="card">
            <Stats items={[["Total deposits", `${fmt(tok(v.totalAssets, d))} ${s}`, usd(tok(v.totalAssets, d) * (v.debtFeed.price ?? 0))], ["Available", `${fmt(tok(v.available, d))} ${s}`, "Not lent out"], ["Lent out", `${nf(share(v.totalDebt) * 100, 1)}%`, `${fmt(tok(v.totalDebt, d))} ${s}`], ["Net APY", <ApyValue key="apy" a={net.of(v)} loading={net.loading} />, "Now, with rewards", "v"]]} />
            <div className="ch-h"><h2>History</h2><Seg value={view} onChange={setView} options={[["apy", "APY"], ["price", "Share price"], ["deposits", "Deposits"]]} /></div>
            <div className="chart"><LineChart zero={view !== "price"} empty={hist.isPending ? "Loading…" : "No history yet"} points={rows.map((r) => ({ t: r.timestamp, v: view === "apy" ? r.apy : view === "price" ? r.sharePrice : r.totalDeposits }))} format={(x) => (view === "apy" ? `${nf(x, 1)}%` : view === "price" ? nf(x, 4) : fmt(x))} /></div>
          </div>
          <div className="card">
            <div className="mhead"><h2>Where the money is</h2></div>
            <div className="scroll"><table className="tb stack la"><thead><tr><th>Allocation</th><th>Weight</th><th>Amount</th><th>Share</th></tr></thead><tbody>
              <tr><td>Fixed-rate loans</td><td data-l="Weight">—</td><td data-l="Amount">{fa(v.totalDebt, d, s)}</td><td data-l="Share"><Meter f={share(v.totalDebt)} />{nf(share(v.totalDebt) * 100, 1)}%</td></tr>
              {v.subVaults.map((x) => <tr key={x.address}><td>{x.url ? <a href={x.url} target="_blank" rel="noreferrer">{x.name}</a> : x.name}{!x.active && <> <span className="tag">Off</span></>}</td><td data-l="Weight">{x.weight}</td><td data-l="Amount">{fa(x.assets, d, s)}</td><td data-l="Share"><Meter f={share(x.assets)} />{nf(share(x.assets) * 100, 1)}%</td></tr>)}
              <tr><td>Idle</td><td data-l="Weight">—</td><td data-l="Amount">{fa(loose, d, s)}</td><td data-l="Share"><Meter f={share(loose)} />{nf(share(loose) * 100, 1)}%</td></tr>
            </tbody></table></div>
          </div>
          <div className="card">
            <div className="mhead"><h2>Fixed-rate markets</h2></div>
            {v.markets.length ? <div className="scroll"><table className="tb stack la"><thead><tr><th>Collateral</th><th>Maturity</th><th>Max LTV</th><th>Liquidation LTV</th><th>Rates</th></tr></thead><tbody>
              {v.markets.map((m) => <tr key={m.key}><td><a className="asset" href={`/monad/borrow/${v.address}/${m.key}`}><TokenIcon t={m.collateral.token} z={24} />{m.collateral.token.symbol}</a></td><td data-l="Maturity">{day(m.maturity)}</td><td data-l="Max LTV">{m.collateral.ltv / 100}%</td><td data-l="Liquidation LTV">{m.collateral.lltv / 100}%</td><td data-l="Rates">{rates(m.offers.map((o) => o.rate))}</td></tr>)}
            </tbody></table></div> : <Empty><b>No fixed-rate markets yet.</b></Empty>}
          </div>
          <div className="card">
            <div className="mhead"><h2>Deposits and withdrawals</h2></div>
            {tx.length ? <div className="scroll"><table className="tb stack la"><tbody>{tx.map((x, i) => <tr key={i}><td>{x.k}</td><td data-l="Amount">{fa(BigInt(x.assets), d, s)}</td><td data-l="Wallet">{short(x.owner)}</td><td data-l="When"><a href={`${EXPLORER}/tx/${x.transactionHash}`} target="_blank" rel="noreferrer">{day(Number(x.blockTimestamp))} ↗</a></td></tr>)}</tbody></table></div> : <Empty><b>{lends.isPending ? "Loading…" : lends.error ? "Spine's indexer did not answer." : "Nothing yet."}</b></Empty>}
          </div>
        </div>
        <aside className="mgap"><Panel v={v} /><div className="card posc"><div className="ph2"><h2>Vault terms</h2></div><Kv k="Performance fee" v={`${v.perfFee.bps / 100}%`} /><Kv k="Management fee" v={`${v.mgtFee.bps / 100}%`} /><Kv k="Share price" v={nf(v.sharePrice, 6)} /><Kv k="Owner" v={<Addr a={v.owner} />} /></div></aside>
      </div>
    </section>
  );
}
const day = (t: number) => new Date(t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const rates = (r: number[]) => (r.length ? (Math.min(...r) === Math.max(...r) ? `${r[0] / 100}%` : `${Math.min(...r) / 100}% – ${Math.max(...r) / 100}%`) : "—");

function Panel({ v }: { v: Vault }) {
  const [mode, setMode] = useState<"deposit" | "withdraw">("deposit");
  const [amt, setAmt] = useState("");
  const { data: me } = useMe(v);
  const gate = useGate();
  const r = useRun();
  const d = v.asset.decimals, Z = BigInt(0);
  let n = Z;
  try { n = parseUnits(amt.replace(/,/g, "") || "0", d); } catch { n = BigInt(-1); }
  // What the vault can pay out now: the account's shares, capped by money that is not lent out.
  const canTake = me ? (me.shareValue < v.available ? me.shareValue : v.available) : Z;
  const max = !me ? Z : mode === "deposit" ? (me.asset < v.maxDeposit ? me.asset : v.maxDeposit) : canTake;
  const bad = n < Z ? "Enter a number" : me && n > max ? (mode === "deposit" ? (n > me.asset ? `Not enough ${v.asset.symbol}` : "Over the deposit cap") : me.shareValue > v.available && n <= me.shareValue ? "Not enough free liquidity" : "More than your position") : v.paused ? "This vault is paused" : "";
  const go = async () => {
    if (!me) return;
    const steps = [];
    if (mode === "deposit") {
      if (me.assetAllowance < n) steps.push({ label: `Approve ${v.asset.symbol}`, to: v.asset.address, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [v.address, n] }) });
      steps.push({ label: "Deposit", to: v.address, data: encodeFunctionData({ abi: vaultAbi, functionName: "deposit", args: [n, me.address] }) });
    } else if (n === me.shareValue && me.maxRedeem > Z) steps.push({ label: "Withdraw all", to: v.address, data: encodeFunctionData({ abi: vaultAbi, functionName: "redeem", args: [me.maxRedeem, me.address, me.address] }) });
    else steps.push({ label: "Withdraw", to: v.address, data: encodeFunctionData({ abi: vaultAbi, functionName: "withdraw", args: [n, me.address, me.address] }) });
    if (await r.run(steps)) setAmt("");
  };
  return (
    <div className="card panel">
      <Seg value={mode} onChange={(m) => { setMode(m); setAmt(""); }} options={[["deposit", "Deposit"], ["withdraw", "Withdraw"]]} />
      <div className="amt">
        <div className="t"><span>Amount</span><span><TokenIcon t={v.asset} z={18} />{v.asset.symbol}</span></div>
        <input id="amount" inputMode="decimal" placeholder="0.00" value={amt} onChange={(e) => setAmt(e.target.value)} aria-label={`${mode} amount`} />
        <div className="cap"><span>{mode === "deposit" ? "Wallet" : "Available to you"}<b>{me ? fa(max, d, v.asset.symbol) : "—"}</b></span><button className="max" disabled={!me} onClick={() => setAmt(formatUnits(max, d))}>Max</button></div>
      </div>
      <Kv k="Your position" v={me ? fa(me.shareValue, d, v.asset.symbol) : "—"} />
      <div className="err">{amt && bad}</div>
      <button className="go" disabled={gate.ready && (r.busy || n <= Z || Boolean(bad) || !me)} onClick={gate.ready ? go : gate.act}>{gate.ready ? (r.busy ? "Working…" : mode === "deposit" ? `Deposit ${v.asset.symbol}` : `Withdraw ${v.asset.symbol}`) : gate.label}</button>
      <Steps r={r} />
    </div>
  );
}
