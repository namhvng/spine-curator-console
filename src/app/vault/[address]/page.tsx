"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type { Address } from "viem";
import { encodeFunctionData, formatUnits, parseUnits, zeroAddress } from "viem";
import { vaultV2Abi } from "@/lib/abis/vaultV2Abi";
import { erc20Abi } from "@/lib/abis/erc20Abi";
import { decodeMarketData, morphoMarketId } from "@/lib/ids";
import { isListedVault, useVault, useVaultPosition } from "@/lib/useLending";
import { depositCapacity, previewShares, vaultApy, vaultLiquidity } from "@/lib/user";
import { useStore } from "@/lib/store";
import { useTxFlow, type Step } from "@/lib/useTxFlow";
import { EXPLORER } from "@/lib/config";
import type { VaultSnapshot } from "@/lib/reader";
import { Box, CuratorCell, Empty, fa, fmt, fmtP, Ic, isStable, Kv, lp, Meter, nf, parseAmt, Pair, pct, Seg, shortAddr, Stats, Tabs, Tk, tok, usd } from "@/components/spine/kit";
import { Back, TxSteps, useWalletGate } from "@/components/spine/bits";
import { LineChart } from "@/components/spine/LineChart";
import { ActivityTable } from "@/components/spine/Activity";
import { ago, useApi, type ApiEvent } from "@/lib/api";
import { useAccount } from "wagmi";

const MAX = BigInt(2) ** BigInt(255);

export default function VaultPage() {
  const { address } = useParams<{ address: string }>();
  const { data: snap, isLoading, error } = useVault(address);
  const addUserVault = useStore((s) => s.addUserVault);
  useEffect(() => {
    if (snap) addUserVault(snap.vault);
  }, [snap, addUserVault]);

  if (!snap)
    return (
      <section className="page wrap">
        <Back href="/">Lending markets</Back>
        <div className="card">
          <Empty>
            <b>{isLoading ? "Loading vault…" : "Vault not found"}</b>
            {error ? (error as Error).message : isLoading ? "Reading from RISE" : "Check the address."}
          </Empty>
        </div>
      </section>
    );
  return <VaultView snap={snap} />;
}

function VaultView({ snap }: { snap: VaultSnapshot }) {
  const router = useRouter();
  const a = snap.asset;
  const stable = isStable(a.symbol);
  const $ = (x: bigint) => (stable ? usd(tok(x, a.decimals)) : fa(x, a.decimals, a.symbol));
  const apy = vaultApy(snap);
  const liq = vaultLiquidity(snap);
  // share of the vault's assets that borrowers are actually using
  const util = snap.totalAssets > BigInt(0) ? snap.markets.reduce((s, m) => s + Number(m.vaultSupply) * m.utilization, 0) / Number(snap.totalAssets) : 0;
  const liqMarket = decodeMarketData(snap.liquidityData);
  const liqId = liqMarket ? morphoMarketId(liqMarket) : undefined;
  const [tab, setTab] = useState<"alloc" | "exp" | "caps">("alloc");
  const [perf, setPerf] = useState<"apy" | "ta" | "sp" | "ut">("apy");
  const [dtab, setDtab] = useState<"cfg" | "tx" | "cur">("cfg");
  const hist = useApi<{ points: { ts: string; total_assets: string; share_price: string; net_apy: number; utilization: number }[] }>(`/api/vault/${snap.vault}/history?days=90`, 120_000);
  const flows = useApi<{ events: ApiEvent[] }>(dtab === "tx" ? `/api/vault/${snap.vault}/activity?kind=flows&limit=50` : undefined);
  const curatorLog = useApi<{ events: ApiEvent[] }>(dtab === "cur" ? `/api/vault/${snap.vault}/activity?kind=curator&limit=50` : undefined);
  const unit = () => ({ decimals: a.decimals, symbol: a.symbol });

  const capOf = (idData: string) => snap.caps.find((c) => c.idData === idData);
  const markets = [...snap.markets].sort((x, y) => Number(y.vaultSupply - x.vaultSupply));
  const tl = (name: string) => snap.timelocks.find((t) => t.name === name)?.timelock;
  const dur = (s?: bigint) => {
    if (s === undefined) return "—";
    const n = Number(s);
    return n === 0 ? "None" : n % 86400 === 0 ? `${n / 86400} day${n === 86400 ? "" : "s"}` : n % 3600 === 0 ? `${n / 3600} h` : `${n} s`;
  };
  const gated = Object.values(snap.gates).some((g) => g !== zeroAddress);

  return (
    <section className="page wrap">
      <Back href="/">Lending markets</Back>
      <div className="dh">
        <div className="l">
          <span className="ics">
            <Ic s={a.symbol} z={40} />
            <Ic s={a.symbol} z={40} />
          </span>
          <div>
            <h1>
              {a.symbol} <span className="tk">/ {snap.symbol}</span>
            </h1>
            <div className="meta">
              <span className="badge">◆ RISE</span>
              {snap.name} · Curated vault
            </div>
          </div>
        </div>
        <div className="r">
          Current APY<b>{pct(apy.net)}</b>
          <span>Net of {lp(Number(snap.performanceFee) / 1e18)} fee</span>
        </div>
      </div>

      <div className="split">
        <div>
          <div className="card">
            <div className="ch-h">
              <div>
                <h2>Vault performance</h2>
                <p>Yield, deposits, share price and capital utilization over time</p>
              </div>
              <Seg value={perf} onChange={setPerf} options={[["apy", "APY"], ["ta", "Deposits"], ["sp", "Share price"], ["ut", "Utilization"]]} />
            </div>
            <Stats
              items={[
                ["Total assets", $(snap.totalAssets), fa(snap.totalAssets, a.decimals, a.symbol)],
                ["Available liquidity", $(liq), fa(liq, a.decimals, a.symbol)],
                ["Utilization", pct(util), "Assets lent to borrowers"],
                ["Share price", fmtP(tok(snap.sharePrice, a.decimals)), `${a.symbol} per ${snap.symbol}`],
              ]}
            />
            <div className="chart">
              <div className="lab">{{ apy: "Vault APY (net)", ta: `Total deposits, ${a.symbol}`, sp: "Share price", ut: "Utilization" }[perf]}</div>
              <LineChart
                points={(hist.data?.points ?? []).map((p) => ({ t: Number(p.ts), v: perf === "apy" ? Number(p.net_apy) : perf === "ta" ? tok(BigInt(p.total_assets), a.decimals) : perf === "sp" ? tok(BigInt(p.share_price), a.decimals) : Number(p.utilization) }))}
                format={(v) => (perf === "apy" || perf === "ut" ? pct(v) : perf === "sp" ? fmtP(v) : fmt(v))}
                zero={perf === "ta" || perf === "ut"}
                empty={hist.unavailable ? "History appears once the site's database is connected" : undefined}
              />
            </div>
            <div className="stats" style={{ borderBottom: 0, borderTop: "1px solid var(--line)" }}>
              <div>
                <small>Gross APY</small>
                <b className="green">{pct(apy.gross)}</b>
                <small style={{ fontWeight: 400 }}>Before the curator fee</small>
              </div>
              <div>
                <small>Idle</small>
                <b>{$(snap.idle)}</b>
                <small style={{ fontWeight: 400 }}>Held in the vault, not lent</small>
              </div>
              <div>
                <small>Deposit capacity</small>
                <b>{(() => { const c = depositCapacity(snap); return c === undefined ? "No cap" : $(c); })()}</b>
                <small style={{ fontWeight: 400 }}>Room under the caps</small>
              </div>
              <div>
                <small>Shares outstanding</small>
                <b>{fmt(tok(snap.totalSupply, 18))}</b>
                <small style={{ fontWeight: 400 }}>{snap.symbol}</small>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="ch-h" style={{ border: 0, paddingBottom: 6 }}>
              <div>
                <h2>Capital allocation</h2>
                <p>How deposited assets are routed and secured</p>
              </div>
              <span className="badge">
                {snap.markets.length} market{snap.markets.length === 1 ? "" : "s"}
              </span>
            </div>
            <Tabs value={tab} onChange={setTab} options={[["alloc", "Market allocation"], ["exp", "Collateral exposure"], ["caps", "Caps"]]} />
            <div className="scroll">
              {tab === "alloc" && (
                <table className="tb stack">
                  <thead>
                    <tr>{["Market", "Provider", "Market ID", "Supplied", "Cap", "Percentage", "APY"].map((h) => <th key={h}>{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {markets.map((m) => {
                      const cap = capOf(m.capIdData)?.absoluteCap ?? BigInt(0);
                      const s = m.vaultSupply;
                      return (
                        <tr key={m.id} className="lnk" onClick={() => router.push(`/market/${m.id}`)}>
                          <td data-l="Market">
                            <div className="asset">
                              <Pair a={m.collateral.symbol} b={m.loan.symbol} z={28} />
                              <div>
                                {m.collateral.symbol} / {m.loan.symbol} {m.id === liqId && <span className="tag v">Liquidity</span>}
                                <small>LLTV {lp(Number(m.params.lltv) / 1e18)}</small>
                              </div>
                            </div>
                          </td>
                          <td data-l="Provider">
                            <span className="asset" style={{ gap: 6 }}>
                              <span className="ic" style={{ width: 20, height: 20, fontSize: 10, background: "#2470ff" }}>M</span>Morpho
                            </span>
                          </td>
                          <td data-l="Market ID">
                            <code>{m.id.slice(0, 6)}…</code>
                            <button className="cp" aria-label="Copy market ID" onClick={(e) => { e.stopPropagation(); navigator.clipboard.writeText(m.id); }}>⧉</button>
                          </td>
                          <td data-l="Supplied">{fmt(tok(s, a.decimals))}</td>
                          <td data-l="Cap">
                            {cap > BigInt(0) ? (
                              <>
                                <Meter f={Number(s) / Number(cap)} />
                                {cap >= MAX / BigInt(2) ? "∞" : fmt(tok(cap, a.decimals))}
                              </>
                            ) : (
                              <span className="tag">0 · off</span>
                            )}
                          </td>
                          <td data-l="Percentage">{pct(snap.totalAssets > BigInt(0) ? Number(s) / Number(snap.totalAssets) : 0)}</td>
                          <td data-l="APY" className="green">{pct(m.supplyApy)}</td>
                        </tr>
                      );
                    })}
                    <tr>
                      <td data-l="Market">
                        <div className="asset">
                          <Ic s={a.symbol} z={28} />
                          <div>
                            Idle<small>Not lent</small>
                          </div>
                        </div>
                      </td>
                      <td data-l="Provider">—</td>
                      <td data-l="Market ID">—</td>
                      <td data-l="Supplied">{fmt(tok(snap.idle, a.decimals))}</td>
                      <td data-l="Cap">—</td>
                      <td data-l="Percentage">{pct(snap.totalAssets > BigInt(0) ? Number(snap.idle) / Number(snap.totalAssets) : 0)}</td>
                      <td data-l="APY" className="green">{pct(0)}</td>
                    </tr>
                  </tbody>
                </table>
              )}
              {tab === "exp" && (
                <table className="tb stack">
                  <thead>
                    <tr>{["Collateral", "Markets", "Exposure", "Share"].map((h) => <th key={h}>{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {Object.values(
                      snap.markets.reduce<Record<string, { sym: string; amt: bigint; n: number }>>((g, m) => {
                        const k = m.collateral.address.toLowerCase();
                        g[k] ??= { sym: m.collateral.symbol, amt: BigInt(0), n: 0 };
                        g[k].amt += m.vaultSupply;
                        g[k].n += 1;
                        return g;
                      }, {}),
                    )
                      .sort((x, y) => Number(y.amt - x.amt))
                      .map((o) => (
                        <tr key={o.sym}>
                          <td data-l="Collateral"><div className="asset"><Ic s={o.sym} z={28} /><div>{o.sym}</div></div></td>
                          <td data-l="Markets">{o.n}</td>
                          <td data-l="Exposure">{fa(o.amt, a.decimals, a.symbol)}</td>
                          <td data-l="Share">
                            <Meter f={snap.totalAssets > BigInt(0) ? Number(o.amt) / Number(snap.totalAssets) : 0} />
                            {pct(snap.totalAssets > BigInt(0) ? Number(o.amt) / Number(snap.totalAssets) : 0, 1)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
              {tab === "caps" && (
                <table className="tb stack">
                  <thead>
                    <tr>{["Cap", "Allocated", "Absolute cap", "Relative cap"].map((h) => <th key={h}>{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {snap.caps
                      .filter((c) => c.kind !== "other")
                      .map((c) => (
                        <tr key={c.id}>
                          <td data-l="Cap">{c.kind === "adapter" ? "Whole adapter" : c.kind === "collateral" ? c.label : `Market ${c.label}`}</td>
                          <td data-l="Allocated">{fmt(tok(c.allocation, a.decimals))}</td>
                          <td data-l="Absolute cap">
                            <Meter f={c.absoluteCap > BigInt(0) ? Number(c.allocation) / Number(c.absoluteCap) : 0} />
                            {c.absoluteCap >= MAX / BigInt(2) ? "∞" : fmt(tok(c.absoluteCap, a.decimals))}
                          </td>
                          <td data-l="Relative cap">{c.relativeCap >= BigInt(10) ** BigInt(18) ? "100%" : pct(Number(c.relativeCap) / 1e18, 1)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          <div className="card">
            <Tabs value={dtab} onChange={setDtab} options={[["cfg", "Vault details"], ["tx", "Transactions"], ["cur", "Curator activity"]]} />
            {dtab === "tx" && <div className="scroll"><ActivityTable events={flows.data?.events} unavailable={flows.unavailable} unit={unit} empty="Deposits and withdrawals show up here." /></div>}
            {dtab === "cur" && <div className="scroll"><ActivityTable events={curatorLog.data?.events} unavailable={curatorLog.unavailable} unit={unit} empty="Cap changes, allocations and role changes show up here." /></div>}
            {dtab === "cfg" && (
            <div className="cfg">
              <h3>Vault configuration</h3>
              <Box l="Asset"><Tk s={a.symbol} /></Box>
              <Box l="Vault address"><a href={`${EXPLORER}/address/${snap.vault}`} target="_blank" rel="noreferrer"><code>{shortAddr(snap.vault)}</code></a></Box>
              <Box l="Version">Morpho Vault V2</Box>
              <Box l="Curator"><CuratorCell z={18} listed={isListedVault(snap.vault)} curator={snap.curator} /></Box>
              <Box l="Owner"><code>{shortAddr(snap.owner)}</code></Box>
              <Box l="Performance fee">{lp(Number(snap.performanceFee) / 1e18)}</Box>
              <Box l="Management fee">{pct((Number(snap.managementFee) / 1e18) * 31_536_000, 2)} / yr</Box>
              <Box l="Max rate">{snap.maxRate > BigInt(0) ? `${nf((Number(snap.maxRate) / 1e18) * 31_536_000 * 100, 0)}% APR` : "Not set"}</Box>
              <Box l="Liquidity market">{liqMarket ? `${snap.markets.find((m) => m.id === liqId)?.collateral.symbol ?? "?"} / ${a.symbol}` : "None (deposits stay idle)"}</Box>
              <Box l="Cap increase timelock">{dur(tl("increaseAbsoluteCap"))}</Box>
              <Box l="Fee change timelock">{dur(tl("setPerformanceFee"))}</Box>
              <Box l="Access">{gated ? "Gated" : "Open to anyone"}</Box>
            </div>
            )}
          </div>
        </div>

        <aside>
          <DepositPanel snap={snap} />
          <Position snap={snap} />
          <p className="mute" style={{ fontSize: 12, margin: "12px 2px 0" }}>
            <Link href="/curator" onClick={() => useStore.getState().setVault(snap.vault)}>Curator console for this vault →</Link>
          </p>
        </aside>
      </div>
    </section>
  );
}

function Position({ snap }: { snap: VaultSnapshot }) {
  const { data: pos } = useVaultPosition(snap);
  const { address } = useAccount();
  const mine = useApi<{ events: ApiEvent[] }>(address ? `/api/vault/${snap.vault}/activity?kind=flows&account=${address}&limit=5` : undefined);
  const a = snap.asset;
  const has = pos && pos.shares > BigInt(0);
  return (
    <div className="card posc">
      <div className="ph2">
        <h2>Your position</h2>
        {has ? <span className="tag v">Depositor</span> : <span className="badge">No deposits</span>}
      </div>
      <Kv k="Deposited" v={fa(pos?.assets, a.decimals, a.symbol)} />
      <Kv k="Shares" v={fa(pos?.shares, 18, snap.symbol)} />
      <Kv k="Share of vault" v={pct(pos && snap.totalSupply > BigInt(0) ? Number(pos.shares) / Number(snap.totalSupply) : 0, 3)} />
      <Kv k="Wallet balance" v={fa(pos?.walletBalance, a.decimals, a.symbol)} />
      <Kv k="Projected yearly earnings" v={fa(pos ? (pos.assets * BigInt(Math.round(vaultApy(snap).net * 1e6))) / BigInt(1e6) : undefined, a.decimals, a.symbol)} />
      {mine.data && mine.data.events.length > 0 && (
        <>
          <div className="imp" style={{ padding: "4px 16px 0" }}>Your activity</div>
          {mine.data.events.map((e) => (
            <Kv key={`${e.tx}-${e.log_index}`} k={`${e.kind === "deposit" ? "Deposited" : "Withdrew"} · ${ago(e.ts)}`} v={fa(e.assets ? BigInt(e.assets) : undefined, a.decimals, a.symbol)} />
          ))}
        </>
      )}
    </div>
  );
}

function DepositPanel({ snap }: { snap: VaultSnapshot }) {
  const [mode, setMode] = useState<"dep" | "wd">("dep");
  const [raw, setRaw] = useState("");
  const gate = useWalletGate();
  const flow = useTxFlow();
  const { data: pos } = useVaultPosition(snap);
  const a = snap.asset;
  const dep = mode === "dep";
  const n = parseAmt(raw);
  const amount = useMemo(() => {
    if (!(n > 0)) return BigInt(0);
    try {
      return parseUnits(n.toFixed(a.decimals), a.decimals);
    } catch {
      return BigInt(0);
    }
  }, [n, a.decimals]);

  const cap = depositCapacity(snap);
  const liq = vaultLiquidity(snap);
  const held = pos?.assets ?? BigInt(0);
  // Deposit: show the wallet balance; Max is the smaller of balance and the room under the caps.
  const bal = pos?.walletBalance ?? BigInt(0);
  const depMax = cap !== undefined && cap < bal ? cap : bal;
  const max = dep ? depMax : held < liq ? held : liq;
  const liqM = decodeMarketData(snap.liquidityData);
  const route = liqM ? `${snap.markets.find((m) => m.id === morphoMarketId(liqM))?.collateral.symbol ?? "?"} / ${a.symbol} market` : "Vault (idle)";
  const fmtA = (x: bigint) => fa(x, a.decimals, a.symbol);

  let err = "";
  if (raw && !(n > 0)) err = "Enter a number, such as 250k or 1.5m";
  else if (amount > BigInt(0)) {
    if (dep) {
      if (cap !== undefined && amount > cap) err = `Above capacity: only ${fmtA(cap)} fits under the caps`;
      else if (gate.ready && pos && amount > pos.walletBalance) err = `Your wallet holds ${fmtA(pos.walletBalance)}`;
    } else {
      if (gate.ready && amount > held + held / BigInt(10000)) err = `You only have ${fmtA(held)} here`;
      else if (amount > liq) err = `Not enough liquidity: ${fmtA(liq)} can be withdrawn now`;
    }
  }
  const shares = previewShares(snap, amount);
  const rows: [string, string][] = dep
    ? [["You deposit", amount ? fmtA(amount) : "0.00"], ["You receive", amount ? fa(shares, 18, snap.symbol) : "0.00"], ["Routed to", amount && !err ? route : "—"]]
    : [["You withdraw", amount ? fmtA(amount) : "0.00"], ["Shares burned", amount ? fa(shares, 18, snap.symbol) : "0.00"], ["Pulled from", amount && !err ? (snap.idle >= amount ? "Vault (idle)" : route) : "—"]];

  const go = async () => {
    if (!gate.ready) return gate.act();
    const me = gate.address as Address;
    const steps: Step[] = [];
    if (dep) {
      if ((pos?.allowance ?? BigInt(0)) < amount) steps.push({ label: `Approve ${a.symbol}`, to: a.address, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [snap.vault, amount] }) });
      steps.push({ label: `Deposit ${fmtA(amount)}`, to: snap.vault, data: encodeFunctionData({ abi: vaultV2Abi, functionName: "deposit", args: [amount, me] }) });
    } else {
      const all = pos && amount >= held - held / BigInt(10000);
      steps.push(
        all
          ? { label: `Withdraw everything (${fmtA(held)})`, to: snap.vault, data: encodeFunctionData({ abi: vaultV2Abi, functionName: "redeem", args: [pos!.shares, me, me] }) }
          : { label: `Withdraw ${fmtA(amount)}`, to: snap.vault, data: encodeFunctionData({ abi: vaultV2Abi, functionName: "withdraw", args: [amount, me, me] }) },
      );
    }
    if (await flow.run(steps)) setRaw("");
  };

  const label = !gate.ready ? gate.label : flow.busy ? "Confirm in wallet…" : `${dep ? "Deposit" : "Withdraw"} ${a.symbol}`;
  const disabled = flow.busy || (gate.ready && (!(amount > BigInt(0)) || !!err));

  return (
    <div className="card panel">
      <Seg value={mode} onChange={(m) => { setMode(m); flow.reset(); }} options={[["dep", "Deposit"], ["wd", "Withdraw"]]} />
      <div className="amt">
        <div className="t">
          <span>{dep ? "Deposit amount" : "Withdraw amount"}</span>
          <span><Tk s={a.symbol} /></span>
        </div>
        <input value={raw} onChange={(e) => setRaw(e.target.value)} inputMode="decimal" placeholder="0.00" autoComplete="off" aria-label="Amount" />
        <div className="usd">≈ {isStable(a.symbol) ? usd(n > 0 ? n : 0) : `${fmt(n > 0 ? n : 0)} ${a.symbol}`}</div>
        <div className="cap">
          <span>
            {dep ? "Balance" : "Available"}
            <b>{fmtA(dep ? bal : max)}</b>
          </span>
          <button className="max" onClick={() => setRaw(formatUnits(max, a.decimals))}>⇡ Max</button>
        </div>
      </div>
      <div className="err">{err}</div>
      <div className="imp">Position impact</div>
      {rows.map(([k, v]) => <Kv key={k} k={k} v={v} />)}
      <button className="go" disabled={disabled} onClick={go}>{label}</button>
      <TxSteps steps={flow.steps} state={flow.state} error={flow.error} />
      <p className="mute" style={{ fontSize: 12, margin: "10px 0 0" }}>
        {gate.ready ? `Acting as ${shortAddr(gate.address)}.` : "Connect a wallet on RISE to deposit or withdraw."}
      </p>
    </div>
  );
}
