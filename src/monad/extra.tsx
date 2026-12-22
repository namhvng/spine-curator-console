"use client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { encodeFunctionData, erc20Abi, formatUnits, isAddress, isAddressEqual, zeroAddress, type Address } from "viem";
import { useAccount } from "wagmi";
import { LineChart } from "@/components/spine/LineChart";
import { Empty, fa, fmt, Kv, nf, pct, Seg, tok, usd } from "@/components/spine/kit";
import { Addr, fetchJson, indexer, Steps, TokenIcon, txError, useBackend, useClient, useGate, useHistory, useMonad, useNow, useRun } from "./app";
import { A, changeCall, controllerAbi, EXPLORER, health, managerAbi, many, MERKL, merklAbi, readAccount, readFeeds, readSafes, readTokens, span, vaultAbi, type Account, type Collateral, type Owed, type Position, type Token, type Vault } from "./core";
import { addrBad, amount, F, num } from "./form";

// Parts of the manage and liquidation pages that go beyond one setting.
const Z = BigInt(0);
const day = (t: number) => new Date(t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export function History({ v }: { v: Vault }) {
  const [view, setView] = useState<"apy" | "price" | "deposits" | "borrowed">("apy");
  const h = useHistory(v.address);
  const rows = h.data ?? [];
  return (
    <div className="card">
      <div className="ch-h"><h2>History</h2><Seg value={view} onChange={setView} options={[["apy", "APY"], ["price", "Share price"], ["deposits", "Deposits"], ["borrowed", "Borrowed"]]} /></div>
      <div className="chart"><LineChart zero={view !== "price"} empty={h.isPending ? "Loading…" : "No history yet"} points={rows.map((r) => ({ t: r.timestamp, v: view === "apy" ? r.apy : view === "price" ? r.sharePrice : view === "deposits" ? r.totalDeposits : r.totalBorrowed }))} format={(x) => (view === "apy" ? `${nf(x, 1)}%` : view === "price" ? nf(x, 4) : fmt(x))} /></div>
    </div>
  );
}

/** Who can act on this vault, including Spine's own managers. */
export function Roles({ v }: { v: Vault }) {
  const client = useClient();
  const q = useQuery({
    queryKey: ["roles", v.address, v.owner, v.controllerOwner, v.managers], staleTime: 300_000,
    queryFn: async () => {
      const [head] = await many(client, [{ address: v.managers, abi: managerAbi, functionName: "owner" }]);
      const who = [...new Set([v.owner, v.controllerOwner, head as Address | undefined].filter(Boolean))] as Address[];
      const [safes, active] = await Promise.all([readSafes(client, who), head ? many(client, [{ address: v.managers, abi: managerAbi, functionName: "isManager", args: [head] }]) : [undefined]]);
      return { head: head as Address | undefined, active: Boolean(active[0]), safes };
    },
  });
  const made = useQuery({ queryKey: ["created", v.address], staleTime: Infinity, queryFn: () => indexer<{ spineVaultCreateds: { blockTimestamp: string; transactionHash: string }[] }>("created", v.address) });
  const born = made.data?.spineVaultCreateds?.[0];
  const badge = (a: Address, contract?: boolean) => { const s = q.data?.safes[a.toLowerCase()]; return s ? <span className="tag g">Safe, {s}</span> : contract ? <span className="tag g">Contract</span> : q.data ? <span className="tag a">Single key</span> : null; };
  return (
    <div className="card posc"><div className="ph2"><h2>Roles</h2></div>
      <Kv k="Owner" v={<><Addr a={v.owner} /> {badge(v.owner, v.ownerIsContract)}</>} />
      <Kv k="Controller owner" v={isAddressEqual(v.owner, v.controllerOwner) ? "Same" : <><Addr a={v.controllerOwner} /> <span className="tag a">Different</span></>} />
      <Kv k="Spine manager" v={q.data?.head ? <><Addr a={q.data.head} /> {badge(q.data.head)}</> : q.isPending ? "…" : "—"} />
      <Kv k="Manager list" v={<Addr a={v.managers} />} />
      <Kv k="Created" v={born ? <a href={`${EXPLORER}/tx/${born.transactionHash}`} target="_blank" rel="noreferrer">{day(Number(born.blockTimestamp))} ↗</a> : made.isPending ? "…" : "Not indexed"} />
      <p className="small mute" style={{ margin: 0, padding: "12px 16px 14px" }}>Spine&apos;s managers can pause or unpause this vault and cancel its pending changes. They cannot change its settings or move its money.</p>
    </div>
  );
}

export function Suppliers({ v }: { v: Vault }) {
  const client = useClient();
  const q = useQuery({
    queryKey: ["suppliers", v.address, v.readAt], placeholderData: (p) => p,
    queryFn: async () => {
      const { deposits } = await indexer<{ deposits: { owner: Address }[] }>("suppliers", v.address);
      const who = [...new Set(deposits.map((d) => d.owner.toLowerCase()))] as Address[];
      const shares = await many(client, who.map((a) => ({ address: v.address, abi: vaultAbi, functionName: "balanceOf", args: [a] })));
      return who.map((a, i) => ({ a, shares: (shares[i] ?? Z) as bigint })).filter((x) => x.shares > Z).sort((x, y) => (y.shares > x.shares ? 1 : -1));
    },
  });
  const rows = q.data ?? [], known = rows.reduce((s, x) => s + x.shares, Z), rest = v.totalSupply > known ? v.totalSupply - known : Z;
  const worth = (s: bigint) => (v.totalSupply > Z ? (s * v.totalAssets) / v.totalSupply : Z), part = (s: bigint) => (v.totalSupply > Z ? Number(s) / Number(v.totalSupply) : 0);
  return (
    <div className="card"><div className="mhead"><h2>Lenders</h2></div>
      {rows.length ? <div className="scroll"><table className="tb stack la"><thead><tr><th>Wallet</th><th>Deposit today</th><th>Share of vault</th></tr></thead><tbody>
        {rows.slice(0, 50).map((x) => <tr key={x.a}><td><Addr a={x.a} /></td><td data-l="Deposit today">{fa(worth(x.shares), v.asset.decimals, v.asset.symbol)}</td><td data-l="Share of vault">{pct(part(x.shares), 1)}</td></tr>)}
        {part(rest) > 0.0005 && <tr><td className="mute">Other holders</td><td data-l="Deposit today">{fa(worth(rest), v.asset.decimals, v.asset.symbol)}</td><td data-l="Share of vault">{pct(part(rest), 1)}</td></tr>}
      </tbody></table></div> : <Empty><b>{q.isPending ? "Loading…" : q.error ? "Spine's indexer did not answer." : "No lenders yet."}</b></Empty>}
    </div>
  );
}

// ---- open loans ----
type Loan = { v: Vault; a: Account; c: Collateral; ps: Position[] };
export function useLoans(vaults?: Vault[]) {
  const client = useClient();
  const now = useNow();
  const list = vaults?.filter((v) => v.totalDebt > Z) ?? [];
  const q = useQuery({
    queryKey: ["liq", list.map((v) => v.address + v.readAt).join()], enabled: Boolean(vaults), placeholderData: (p) => p,
    queryFn: async (): Promise<Loan[]> => (await Promise.all(list.map(async (v) => {
      const { borroweds } = await indexer<{ borroweds: { user: Address }[] }>("borrows", v.controller);
      const users = [...new Set(borroweds.map((b) => b.user.toLowerCase()))] as Address[];
      return (await Promise.all(users.map((u) => readAccount(client, v, u)))).flatMap((a) => v.collaterals.map((c) => ({ v, a, c, ps: a.positions.filter((p) => p.collateral.toLowerCase() === c.token.address.toLowerCase()) })).filter((x) => x.ps.length));
    }))).flat(),
  });
  const rows = (q.data ?? []).map((x) => {
    const h = health(x.v, x.a, x.c, now);
    const grace = (p: Position) => x.v.markets.find((k) => k.maturity === p.maturity && k.collateral.token.address === x.c.token.address)?.offers.find((o) => o.rate === p.rate)?.grace ?? 0;
    const late = x.ps.filter((p) => now > p.maturity + grace(p)), due = x.ps.some((p) => now > p.maturity);
    const s = h.ltv * 10000 > x.c.lltv ? ["Can be liquidated", "r", 4] : late.length ? ["Past grace period", "r", 3] : h.ltv * 10000 > x.c.softLltv ? ["Soft stage", "a", 2] : due ? ["In grace period", "a", 1] : ["Healthy", "g", 0];
    return { ...x, h, late, s: s as [string, string, number] };
  }).sort((a, b) => b.s[2] - a.s[2] || b.h.ltv - a.h.ltv);
  return { rows, error: q.error, loading: !vaults || q.isLoading };
}
type Row = ReturnType<typeof useLoans>["rows"][number];

export function LoanTable({ rows, empty, many: multi }: { rows: Row[]; empty: string; many?: boolean }) {
  const [act, setAct] = useState<string>();
  const id = (x: Row) => x.v.address + x.a.address + x.c.token.address;
  const cur = rows.find((x) => id(x) === act);
  return (
    <>
      {cur && <Liquidate key={act} x={cur} done={() => setAct(undefined)} />}
      <div className="scroll"><table className="tb stack la"><thead><tr>{["Borrower", ...(multi ? ["Vault"] : []), "Collateral", "Debt today", "LTV / limit", "State", ""].map((h, i) => <th key={i}>{h}</th>)}</tr></thead><tbody>
        {rows.map((x) => <tr key={id(x)}><td><Addr a={x.a.address} /></td>{multi && <td data-l="Vault">{x.v.name}</td>}<td data-l="Collateral"><span className="asset"><TokenIcon t={x.c.token} z={24} />{fa(x.h.coll, x.c.token.decimals, x.c.token.symbol)}</span></td><td data-l="Debt today">{fa(x.h.debt, x.v.asset.decimals, x.v.asset.symbol)}<br /><small className="mute">{usd(tok(x.h.debt, x.v.asset.decimals) * (x.v.debtFeed.price ?? 0))}</small></td><td data-l="LTV">{pct(x.h.ltv, 1)} / {x.c.lltv / 100}%</td><td data-l="State"><span className={`tag ${x.s[1]}`}>{x.s[0]}</span></td><td>{x.s[2] >= 2 && <button className="sbtn r" onClick={() => setAct(id(x))}>Liquidate</button>}</td></tr>)}
      </tbody></table>{!rows.length && <Empty><b>{empty}</b></Empty>}</div>
    </>
  );
}
export function Borrowers({ vaults }: { vaults: Vault[] }) {
  const l = useLoans(vaults);
  return <div className="card"><div className="mhead"><h2>Borrowers</h2></div><LoanTable rows={l.rows} empty={l.loading ? "Loading…" : l.error ? "Spine's indexer did not answer." : "No open loans."} /></div>;
}

/**
 * Closing someone else's loan. The contract takes a budget and repays loans until it runs out:
 * maturity 0 closes on LTV, a real maturity closes one loan past its grace period.
 */
function Liquidate({ x, done }: { x: Row; done: () => void }) {
  const { v, a, c } = x;
  const client = useClient();
  const { address } = useAccount();
  const gate = useGate();
  const r = useRun();
  const d = v.asset.decimals, s = v.asset.symbol;
  const ways = [
    ...(x.s[2] === 4 ? [{ k: "full", label: "Over the liquidation LTV", debt: x.h.debt, fn: "liquidate" as const, m: 0, rate: 0 }] : []),
    ...(x.h.ltv * 10000 > c.softLltv && x.h.ltv * 10000 <= c.lltv ? [{ k: "soft", label: "Soft liquidation", debt: x.h.debt, fn: "softLiquidate" as const, m: 0, rate: 0 }] : []),
    ...x.late.map((p) => ({ k: `${p.maturity}-${p.rate}`, label: `Overdue ${p.rate / 100}% loan, ${day(p.maturity)}`, debt: p.debt, fn: "liquidate" as const, m: p.maturity, rate: p.rate })),
  ];
  const [k, setK] = useState(ways[0]?.k);
  const w = ways.find((y) => y.k === k) ?? ways[0];
  const [amt, setAmt] = useState("");
  // The debt grows a little every second, so leave 0.1% of room.
  const full = w ? (w.debt * BigInt(1001)) / BigInt(1000) + BigInt(1) : Z;
  const budget = amt.trim() ? amount(amt, d) : full;
  const q = useQuery({
    queryKey: ["liqme", address, v.controller, a.address, w?.k, String(budget), r.busy], enabled: Boolean(address && w && budget && budget > Z), refetchInterval: 15_000,
    queryFn: async () => {
      const [bal, allowed, slots] = await many(client, [
        { address: v.asset.address, abi: erc20Abi, functionName: "balanceOf", args: [address] },
        { address: v.asset.address, abi: erc20Abi, functionName: "allowance", args: [address, v.controller] },
        { address: v.controller, abi: controllerAbi, functionName: "getSoftLiqOrdSlots", args: [a.address, c.token.address] },
      ]);
      const t = Math.floor(Date.now() / 1000), noOrder = w!.fn === "softLiquidate" && slots && !(slots[2] > Z && BigInt(t) >= slots[2] ? slots[1] : slots[0]).length;
      const out = { bal: (bal ?? Z) as bigint, allowed: (allowed ?? Z) as bigint, noOrder: Boolean(noOrder), pays: undefined as bigint | undefined, error: "" };
      if (out.allowed >= budget! && out.bal >= budget! && !noOrder) {
        const sim = w!.fn === "softLiquidate"
          ? client.simulateContract({ account: address, address: v.controller, abi: controllerAbi, functionName: "softLiquidate", args: [a.address, c.token.address, budget!] })
          : client.simulateContract({ account: address, address: v.controller, abi: controllerAbi, functionName: "liquidate", args: [a.address, c.token.address, w!.m, w!.rate, budget!] });
        await sim.then((y) => { out.pays = y.result; }, (e) => { out.error = txError(e); });
      }
      return out;
    },
  });
  if (!w) return null;
  const needs = q.data && budget !== undefined && q.data.allowed < budget;
  const bad = budget === undefined || budget <= Z ? "Enter an amount" : v.controllerPaused ? "The controller is paused, so nothing can be liquidated" : q.data?.noOrder ? "This borrower has not set a soft liquidation order, so only a full liquidation is possible later" : q.data && q.data.bal < budget ? `Not enough ${s} in your wallet` : q.data?.error ?? "";
  const go = async () => {
    if (!budget) return;
    if (needs) { await r.run([{ label: `Approve ${formatUnits(budget, d)} ${s}`, to: v.asset.address, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [v.controller, budget] }) }]); return; }
    const data = w.fn === "softLiquidate" ? encodeFunctionData({ abi: controllerAbi, functionName: "softLiquidate", args: [a.address, c.token.address, budget] }) : encodeFunctionData({ abi: controllerAbi, functionName: "liquidate", args: [a.address, c.token.address, w.m, w.rate, budget] });
    await r.run([{ label: w.fn === "softLiquidate" ? "Soft liquidate" : "Liquidate", to: v.controller, data }]);
  };
  return (
    <div className="liq">
      <div className="mhead"><div><h2>Liquidate <Addr a={a.address} /></h2><p>You repay the borrower&apos;s {s} from your own wallet and receive their {c.token.symbol} plus the {c.liqPenalty / 100}% penalty.</p></div><button className="btn" disabled={r.busy} onClick={done}>Close</button></div>
      <div className="mform">
        <label><span>Reason</span><select className="input" value={w.k} onChange={(e) => { setK(e.target.value); setAmt(""); }}>{ways.map((y) => <option key={y.k} value={y.k}>{y.label}</option>)}</select></label>
        <F label="Most you will pay" unit={s} value={amt} onChange={setAmt} placeholder={formatUnits(full, d)} hint="Blank covers the whole debt. A smaller amount closes part of it." />
      </div>
      <div style={{ padding: "0 16px" }}><Kv k="Your wallet" v={q.data ? fa(q.data.bal, d, s) : "—"} /><Kv k="You will pay" v={q.data?.pays !== undefined ? fa(q.data.pays, d, s) : needs ? "Shown after approval" : "—"} /></div>
      <div className="mact" style={{ paddingTop: 12 }}><button className="btn btn-danger" disabled={gate.ready && (r.busy || Boolean(bad) || !q.data || (!needs && q.data.pays === undefined))} onClick={gate.ready ? go : gate.act}>{!gate.ready ? gate.label : r.busy ? "Working…" : needs ? `Approve ${s}` : w.fn === "softLiquidate" ? "Soft liquidate" : "Liquidate"}</button>{gate.ready && bad && <span className="err">{bad}</span>}</div>
      <div style={{ padding: "0 16px 12px" }}><Steps r={r} /></div>
    </div>
  );
}

// ---- settings ----
/** The deposit asset's own price feed: a new feed, or a tighter age limit on the same one. */
export function FeedCard({ v }: { v: Vault }) {
  const client = useClient();
  const add = useMonad((s) => s.add);
  const now = useNow();
  const [f, setF] = useState({ a: v.debtFeed.address as string, h: String(v.debtFeed.heartbeat) });
  const ok = isAddress(f.a.trim()), hb = num(f.h);
  const q = useQuery({ queryKey: ["feed", f.a], enabled: ok, queryFn: async () => (await readFeeds(client, [{ address: f.a.trim() as Address, heartbeat: 0 }]))[0] });
  const age = q.data?.updatedAt ? Math.max(1, now - q.data.updatedAt) : 0;
  const hbBad = !(Number.isInteger(hb) && hb > 0 && hb < 2 ** 32) ? "Whole seconds" : age && hb < age ? `The price is already ${span(age)} old, so this would block borrowing now` : false;
  const same = ok && isAddressEqual(f.a.trim() as Address, v.debtFeed.address) && hb === v.debtFeed.heartbeat;
  return (
    <div className="card"><div className="mhead"><h2>{v.asset.symbol} price feed</h2><span className="mute small">Now: at most {span(v.debtFeed.heartbeat)} old</span></div>
      <div className="mform">
        <F wide label="Feed address" value={f.a} onChange={(a) => setF({ ...f, a })} bad={addrBad(f.a) || (q.data && !q.data.price ? "No price at this address" : false)} hint={q.data?.price ? `${q.data.description ?? "Feed"}: $${nf(q.data.price, 4)}, updated ${span(age)} ago` : undefined} />
        <F label="Oldest price accepted" unit="seconds" value={f.h} onChange={(h) => setF({ ...f, h })} bad={hbBad} hint={hb > 0 ? span(hb) : undefined} />
      </div>
      <div className="mact"><button className="btn btn-primary" disabled={!ok || Boolean(hbBad) || same || !q.data?.price} onClick={() => add(changeCall(v, "controller", "setDebtTokenPriceFeed", [{ priceFeed: f.a.trim() as Address, heartbeat: hb }], `${v.asset.symbol} price feed, at most ${span(hb)} old`))}>Add to changes</button></div>
    </div>
  );
}

/** Rewards the vault earned: what waits at Merkl, what already sits in the vault, and one button to take it out. */
export function RewardTokens({ v }: { v: Vault }) {
  const client = useClient();
  const { address } = useAccount();
  const { data: b } = useBackend();
  const add = useMonad((s) => s.add);
  const gate = useGate(), r = useRun();
  const [to, setTo] = useState(v.owner as string);
  const [other, setOther] = useState("");
  const typed = other.trim(), own = [v.asset.address, ...v.subVaults.map((s) => s.address)].map((x) => x.toLowerCase());
  const q = useQuery({
    queryKey: ["rewards", v.address, address, v.readAt, isAddress(typed) ? typed : "", b?.tokens.length], enabled: Boolean(b), placeholderData: (p) => p,
    queryFn: async () => {
      const merkl = await fetchJson<{ owed: Owed[] }>(`/monad/api/merkl?earner=${v.address}`).then((x) => x.owed, () => undefined);
      // Merkl can pay through a wrapper that turns into the real token when claimed.
      const real = await many(client, (merkl ?? []).map((o) => ({ address: o.token, abi: merklAbi, functionName: "token" })));
      const owed = (merkl ?? []).map((o, i) => ({ ...o, real: ((real[i] as string | undefined) ?? o.token).toLowerCase() as Address }));
      const list = [...new Set([A.wmon, ...owed.map((o) => o.real), ...b!.tokens.map((t) => t.address), ...(isAddress(typed) ? [typed] : [])].map((x) => x.toLowerCase()))].filter((x) => !own.includes(x)) as Address[];
      const [held, tokens, ops] = await Promise.all([
        many(client, list.map((a) => ({ address: a, abi: erc20Abi, functionName: "balanceOf", args: [v.address] }))), readTokens(client, list, b),
        many(client, [zeroAddress, address ?? zeroAddress].map((o) => ({ address: MERKL, abi: merklAbi, functionName: "operators", args: [v.address, o] }))),
      ]);
      const rows = list.map((a, i) => {
        const mine = owed.filter((o) => o.real === a), left = mine.filter((o) => BigInt(o.amount) > BigInt(o.claimed) && o.proofs.length);
        return { t: tokens[a] as Token, held: held[i] as bigint | undefined, claim: left, ready: left.reduce((s, o) => s + BigInt(o.amount) - BigInt(o.claimed), Z), soon: mine.reduce((s, o) => s + BigInt(o.pending), Z) };
      });
      return { rows, merkl: Boolean(merkl), canClaim: ops.some((x) => x && x > Z) };
    },
  });
  const rows = (q.data?.rows ?? []).filter((x) => (x.held ?? Z) > Z || x.ready > Z || x.soon > Z || x.t.address.toLowerCase() === typed.toLowerCase());
  const canClaim = Boolean(q.data?.canClaim), waiting = rows.some((x) => x.ready > Z || x.soon > Z);
  const out = rows.map((x) => ({ ...x, n: (x.held ?? Z) + (canClaim ? x.ready : Z) })).filter((x) => x.n > Z);
  const claims = canClaim ? out.flatMap((x) => x.claim) : [];
  const toOk = isAddress(to.trim()) && to.trim() !== zeroAddress, isOwner = address && isAddressEqual(address, v.owner);
  const calls = () => [
    ...(claims.length ? [{ to: MERKL, label: "Claim from Merkl", data: encodeFunctionData({ abi: merklAbi, functionName: "claim", args: [claims.map(() => v.address), claims.map((o) => o.token), claims.map((o) => BigInt(o.amount)), claims.map((o) => o.proofs)] }) }] : []),
    ...out.map((x) => changeCall(v, "vault", "withdrawRewardTokens", [x.t.address, x.n, to.trim() as Address], `Withdraw ${fa(x.n, x.t.decimals, x.t.symbol)}`)),
  ];
  // A delay on this change, or an owner that is not this wallet, goes through the changes list instead.
  const direct = isOwner && !(v.delays["vault:withdrawRewardTokens"] ?? 0);
  const show = (n: bigint, t: Token) => (n > Z && tok(n, t.decimals) < 0.0001 ? `< 0.0001 ${t.symbol}` : fa(n, t.decimals, t.symbol));
  return (
    <div className="card"><div className="mhead"><div><h2>Rewards</h2><p>Extra tokens such as WMON that the destinations pay this vault.</p></div></div>
      {rows.length > 0 && <div className="fit"><table className="tb stack la"><thead><tr><th>Token</th><th>Still being counted</th><th>Ready at Merkl</th><th>In the vault</th></tr></thead><tbody>
        {rows.map((x) => <tr key={x.t.address}><td><span className="asset"><TokenIcon t={x.t} z={24} />{x.t.symbol}</span></td><td data-l="Being counted">{show(x.soon, x.t)}</td><td data-l="Ready at Merkl">{show(x.ready, x.t)}</td><td data-l="In the vault">{x.held === undefined ? "—" : show(x.held, x.t)}</td></tr>)}
      </tbody></table></div>}
      {!rows.length && <Empty><b>{q.isPending ? "Looking for rewards…" : "No rewards yet."}</b></Empty>}
      {q.data && !q.data.merkl && <p className="note note-warn" style={{ margin: "12px 16px 0" }}>Merkl did not answer, so only what is in the vault is shown.</p>}
      {waiting && !canClaim && <p className="note" style={{ margin: "12px 16px 0" }}>Merkl has not switched on claiming for this vault yet. A Spine vault can’t claim by itself, so <a className="vio" href="https://docs.merkl.xyz/earn-with-merkl/autoclaim" target="_blank" rel="noreferrer">ask Merkl’s team</a> to set up autoclaim for {v.address}.</p>}
      <div className="mform">
        <F label="Send to" value={to} onChange={setTo} bad={addrBad(to)} />
        <F label="Another token (optional)" value={other} onChange={setOther} placeholder="0x…" bad={addrBad(other) || (own.includes(typed.toLowerCase()) && "The deposit asset and destination shares cannot be taken out")} />
      </div>
      <Steps r={r} />
      <div className="mact"><button className="btn btn-primary" disabled={r.busy || (gate.ready && (!out.length || !toOk))} onClick={() => { if (!gate.ready) return gate.act(); if (direct) r.run(calls()); else add(calls()); }}>
        {!gate.ready ? gate.label : `${claims.length ? "Claim and withdraw" : "Withdraw"} ${out.length ? out.map((x) => show(x.n, x.t)).join(" + ") : "rewards"}${direct ? "" : " (add to changes)"}`}
      </button></div>
    </div>
  );
}
