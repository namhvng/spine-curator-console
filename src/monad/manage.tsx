"use client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { encodeFunctionData, formatUnits, isAddress, isAddressEqual, maxUint256, zeroAddress, type Address, type Hex } from "viem";
import { useAccount } from "wagmi";
import { Empty, fa, Kv, Meter, nf, pct } from "@/components/spine/kit";
import { Addr, fetchJson, indexer, TokenIcon, useBackend, useClient, useMe, useMonad, useNow } from "./app";
import { abiOf, ASSETS, changeCall, DEBT_FEED_HEARTBEAT, describeCall, feedStale, LOCKS, lockKey, many, readTokens, selectorOf, span, vaultAbi, type Call, type Collateral, type Market, type Offer, type Vault, type Which } from "./core";
import { addrBad, amount, bps, F, num, utc } from "./form";

const Z = BigInt(0);
const day = (t: number) => new Date(t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const cap = (x: bigint, v: Vault) => (x >= maxUint256 / BigInt(2) ? "No limit" : fa(x, v.asset.decimals, v.asset.symbol));

export function Overview({ v }: { v: Vault }) {
  const now = useNow();
  const share = (x: bigint) => (v.totalAssets > Z ? Number(x) / Number(v.totalAssets) : 0);
  return (
    <div className="cgrid" style={{ marginTop: 0 }}>
      <div className="card posc"><div className="ph2"><h2>Settings</h2></div>
        <Kv k="Owner" v={<><Addr a={v.owner} /> {v.ownerIsContract ? <span className="tag g">Contract</span> : <span className="tag a">Single key</span>}</>} />
        <Kv k="Controller owner" v={isAddressEqual(v.owner, v.controllerOwner) ? "Same" : <><Addr a={v.controllerOwner} /> <span className="tag a">Different</span></>} />
        <Kv k="Deposit cap" v={cap(v.depositCap, v)} /><Kv k="Can still be deposited" v={cap(v.maxDeposit, v)} /><Kv k="Performance fee" v={`${v.perfFee.bps / 100}%`} /><Kv k="Management fee" v={`${v.mgtFee.bps / 100}%`} />
        <Kv k="Soft liquidation delay" v={v.softLiqDelay ? span(v.softLiqDelay) : "Not set"} /><Kv k="Longest delay allowed" v={span(v.maxDelay)} />{v.badDebt > Z && <Kv k="Bad debt" v={<span className="red">{fa(v.badDebt, v.asset.decimals, v.asset.symbol)}</span>} />}
      </div>
      <div className="card posc"><div className="ph2"><h2>Price feeds</h2></div>
        {[{ s: v.asset.symbol, f: v.debtFeed }, ...v.collaterals.map((c) => ({ s: c.token.symbol, f: c.feed }))].map(({ s, f }) => <Kv key={s} k={s} v={<>{f.price ? `$${nf(f.price, 4)}` : "—"} <span className={feedStale(f, now) ? "red" : "mute"}>{f.updatedAt ? `${span(Math.max(1, now - f.updatedAt))} old, limit ${span(f.heartbeat)}` : "no price"}</span></>} />)}
      </div>
      <div className="card posc"><div className="ph2"><h2>Allocation</h2></div>
        <Kv k="Fixed-rate loans" v={<><Meter f={share(v.totalDebt)} />{pct(share(v.totalDebt), 1)}</>} />
        {v.subVaults.map((s) => <Kv key={s.address} k={s.name} v={<><Meter f={share(s.assets)} />{pct(share(s.assets), 1)}</>} />)}
        {!v.subVaults.length && <Kv k="Idle destinations" v="None" />}
      </div>
    </div>
  );
}

const useAdd = () => useMonad((s) => s.add);

// ---- credit book ----
export function Credit({ v }: { v: Vault }) {
  const [edit, setEdit] = useState<Collateral | "new">();
  const [mk, setMk] = useState<Market | "new">();
  const now = useNow(60);
  const add = useAdd();
  return (
    <div className="mgap">
      <div className="card">
        <div className="mhead"><div><h2>Collateral</h2></div><button className="btn" onClick={() => setEdit(edit === "new" ? undefined : "new")}>Add collateral</button></div>
        {edit && <CollateralForm key={edit === "new" ? "new" : edit.token.address} v={v} c={edit === "new" ? undefined : edit} done={() => setEdit(undefined)} />}
        {v.collaterals.length ? <div className="scroll"><table className="tb stack la"><thead><tr><th>Token</th><th>Max / soft / liquidation LTV</th><th>Penalty</th><th>Borrow limit</th><th>Heartbeat</th><th></th></tr></thead><tbody>
          {v.collaterals.map((c) => <tr key={c.token.address}><td><span className="asset"><TokenIcon t={c.token} z={24} />{c.token.symbol}</span></td><td data-l="LTVs">{c.ltv / 100}% / {c.softLltv / 100}% / {c.lltv / 100}%{c.softLltv >= c.lltv && <> <span className="tag a">No soft stage</span></>}</td><td data-l="Penalty">{c.liqPenalty / 100}%</td><td data-l="Borrow limit">{cap(c.borrowLimit, v)}</td><td data-l="Heartbeat">{span(c.feed.heartbeat)}</td><td><button className="sbtn" onClick={() => setEdit(c)}>Edit</button> <button className="sbtn r" onClick={() => add(changeCall(v, "controller", "disableCollateral", [c.token.address], `Disable ${c.token.symbol}`))}>Disable</button></td></tr>)}
        </tbody></table></div> : <Empty><b>No collateral yet.</b></Empty>}
      </div>
      <div className="card">
        <div className="mhead"><h2>Markets and offers</h2><button className="btn" disabled={!v.collaterals.length} onClick={() => setMk(mk === "new" ? undefined : "new")}>Create market</button></div>
        {mk && <MarketForm key={mk === "new" ? "new" : mk.key} v={v} m={mk === "new" ? undefined : mk} done={() => setMk(undefined)} />}
        {v.markets.length ? <div className="scroll"><table className="tb stack la"><thead><tr><th>Market</th><th>Maturity</th><th>Rate</th><th>Limit</th><th>Used</th><th></th></tr></thead><tbody>
          {v.markets.flatMap((m) => m.offers.map((o, i) => <tr key={m.key + o.rate}><td>{i === 0 ? <span className="asset"><TokenIcon t={m.collateral.token} z={24} />{m.collateral.token.symbol}</span> : ""}</td><td data-l="Maturity">{i === 0 ? <>{day(m.maturity)}{m.maturity <= now && <> <span className="tag a">Ended</span></>}</> : ""}</td><td data-l="Rate">{o.rate / 100}%</td><td data-l="Limit">{o.limit > Z ? fa(o.limit, v.asset.decimals, v.asset.symbol) : "Closed"}</td><td data-l="Used">{fa(o.borrowed, v.asset.decimals, v.asset.symbol)}</td><td>{i === 0 && <button className="sbtn" onClick={() => setMk(m)}>Edit offers</button>}</td></tr>))}
        </tbody></table></div> : <Empty><b>No markets yet.</b></Empty>}
      </div>
      <LoanCheck v={v} />
    </div>
  );
}

function CollateralForm({ v, c, done }: { v: Vault; c?: Collateral; done: () => void }) {
  const { data: b } = useBackend();
  const client = useClient();
  const add = useAdd();
  const track = useMonad((s) => s.track);
  const [f, setF] = useState({ token: c?.token.address ?? "", feed: c?.feed.address ?? "", hb: c ? String(c.feed.heartbeat) : "", ltv: c ? String(c.ltv / 100) : "", soft: c ? String(c.softLltv / 100) : "", lltv: c ? String(c.lltv / 100) : "", pen: c ? String(c.liqPenalty / 100) : "", limit: c && c.borrowLimit < maxUint256 / BigInt(2) ? formatUnits(c.borrowLimit, v.asset.decimals) : "" });
  const set = (k: keyof typeof f) => (x: string) => setF((y) => ({ ...y, [k]: x }));
  const feed = useQuery({ queryKey: ["oracle", f.token], enabled: isAddress(f.token), queryFn: () => fetchJson<{ oracles: { address: string; heartBeat: number }[] }>(`/monad/api/spine?kind=oracle&address=${f.token}`) });
  const std = ASSETS.find((a) => a.address.toLowerCase() === f.token.toLowerCase());
  const known = feed.data?.oracles[0] ?? (std && !feed.isLoading ? { address: std.feed, heartBeat: DEBT_FEED_HEARTBEAT } : undefined);
  const t = useQuery({ queryKey: ["tok", f.token], enabled: isAddress(f.token), queryFn: async () => (await readTokens(client, [f.token as Address], b))[f.token.toLowerCase()] });
  const [ltv, soft, lltv, pen] = [bps(f.ltv), bps(f.soft), bps(f.lltv), bps(f.pen)];
  const limit = amount(f.limit, v.asset.decimals), hb = num(f.hb);
  const order = ltv !== undefined && soft !== undefined && lltv !== undefined && !(ltv < soft && soft < lltv && lltv < 10000) && "Use max below soft below liquidation";
  const hbBad = f.hb && !(Number.isInteger(hb) && hb > 0) ? "Whole seconds" : known && hb < known.heartBeat ? `Shorter than the feed's own ${known.heartBeat}` : false;
  const ok = isAddress(f.token) && isAddress(f.feed) && ltv && soft && lltv && pen !== undefined && !order && limit && limit > Z && hb > 0 && !(f.hb && !(Number.isInteger(hb) && hb > 0));
  return (
    <>
      <div className="mform">
        {!c && <div className="wide"><span>Token</span><div className="tl-buttons" style={{ margin: 0 }}>{(b?.tokens ?? []).filter((x) => x.address.toLowerCase() !== v.asset.address.toLowerCase()).map((x) => <button key={x.address} className={`btn ${x.address.toLowerCase() === f.token.toLowerCase() ? "btn-primary" : ""}`} onClick={() => set("token")(x.address)}>{x.symbol}</button>)}</div></div>}
        {!c && <F wide label="Token address" value={f.token} onChange={set("token")} bad={addrBad(f.token)} hint={t.data ? `${t.data.symbol}, ${t.data.decimals} decimals` : undefined} />}
        <F wide label="Price feed" value={f.feed} onChange={set("feed")} bad={addrBad(f.feed)} hint={known && known.address.toLowerCase() !== f.feed.toLowerCase() ? <button className="link" onClick={() => setF((y) => ({ ...y, feed: known.address, hb: String(known.heartBeat) }))}>Use the known feed for this token</button> : undefined} />
        <F label="Heartbeat" unit="seconds" value={f.hb} onChange={set("hb")} bad={hbBad} /><F label="Max LTV" unit="%" value={f.ltv} onChange={set("ltv")} /><F label="Soft liquidation LTV" unit="%" value={f.soft} onChange={set("soft")} bad={order} /><F label="Liquidation LTV" unit="%" value={f.lltv} onChange={set("lltv")} />
        <F label="Liquidation penalty" unit="%" value={f.pen} onChange={set("pen")} /><F label="Borrow limit" unit={v.asset.symbol} value={f.limit} onChange={set("limit")} hint="Across all its markets" />
      </div>
      <div className="mact"><button className="btn btn-primary" disabled={!ok} onClick={() => { track(f.token as Address); add(changeCall(v, "controller", "setCollateral", [f.token, { lltv, ltv, softLltv: soft, liqPenalty: pen, borrowLimit: limit, priceData: { priceFeed: f.feed, heartbeat: hb } }], `${c ? "Change" : "Add"} collateral ${c?.token.symbol ?? t.data?.symbol ?? ""}`)); done(); }}>Add to changes</button><button className="btn" onClick={done}>Cancel</button></div>
    </>
  );
}

type Row = { rate: string; limit: string; old?: Offer };
function MarketForm({ v, m, done }: { v: Vault; m?: Market; done: () => void }) {
  const add = useAdd();
  const now = useNow(60);
  const d = v.asset.decimals, o0 = m?.offers[0];
  const [token, setToken] = useState<string>(m?.collateral.token.address ?? v.collaterals[0]?.token.address ?? "");
  const [when, setWhen] = useState(m ? new Date(m.maturity * 1000).toISOString().slice(0, 16) : "");
  const [exit, setExit] = useState(o0 ? String(o0.earlyExit / 100) : "0"), [grace, setGrace] = useState(o0 ? String(o0.grace / 3600) : "24"), [min, setMin] = useState(o0 ? formatUnits(o0.min, d) : "");
  const [rows, setRows] = useState<Row[]>(m ? m.offers.map((o) => ({ rate: String(o.rate / 100), limit: formatUnits(o.limit, d), old: o })) : [{ rate: "", limit: "" }]);
  const [gen, setGen] = useState({ total: "", lo: "", hi: "", step: "0.5" });
  const maturity = m?.maturity ?? utc(when), eb = bps(exit), gs = Math.round(num(grace) * 3600), mn = amount(min || "0", d);
  const filled = rows.filter((r) => r.rate || r.limit), parsed = filled.map((r) => ({ ...r, b: bps(r.rate), l: amount(r.limit, d) }));
  const errs = [
    !m && maturity <= now && "Pick a maturity in the future",
    parsed.some((r) => !r.b || r.l === undefined) && "Every offer needs a rate and a limit",
    new Set(parsed.map((r) => r.b)).size !== parsed.length && "Each rate can be used once",
    eb === undefined && "Enter an early exit penalty",
    eb !== undefined && parsed.some((r) => r.b && eb >= r.b) && "The early exit penalty must be lower than every rate",
    !(gs >= 0) && "Enter a grace period", mn === undefined && "Enter a smallest loan",
    parsed.some((r) => r.old && r.l !== undefined && r.l > Z && r.l < r.old.borrowed) && "A limit is below what is already borrowed. Use 0 to close the offer",
  ].filter(Boolean) as string[];
  const cfg = (b: number, l: bigint) => ({ collateralToken: token as Address, maturity, interestRate: b, earlyExitPenalty: eb!, gracePeriod: gs, borrowLimit: l, borrowMinAmount: mn! });
  const terms = o0 && (eb !== o0.earlyExit || gs !== o0.grace || mn !== o0.min);
  const save = () => {
    const sym = v.collaterals.find((c) => c.token.address === token)?.token.symbol ?? "";
    const calls: Call[] = [];
    const fresh = parsed.filter((r) => !r.old && r.l! > Z);
    parsed.filter((r) => r.old && (r.l !== r.old.limit || terms)).forEach((r) => calls.push(changeCall(v, "controller", "setBorrowConfig", [cfg(r.old!.rate, r.l!)], r.l === Z ? `Close the ${r.old!.rate / 100}% ${sym} offer` : `Change the ${r.old!.rate / 100}% ${sym} offer`)));
    if (fresh.length) calls.push(changeCall(v, "controller", "addBorrowConfigs", [fresh.map((r) => cfg(r.b!, r.l!))], m ? `Add ${fresh.length} ${sym} offer${fresh.length > 1 ? "s" : ""}` : `Create ${sym} market, ${day(maturity)}`));
    if (calls.length) add(calls);
    done();
  };
  const spread = () => {
    const t = num(gen.total), lo = num(gen.lo), hi = num(gen.hi), st = num(gen.step);
    if (!(t > 0 && lo > 0 && hi >= lo && st > 0) || (hi - lo) / st > 40) return;
    const n = Math.floor((hi - lo) / st + 1e-9) + 1;
    setRows([...rows.filter((r) => r.old), ...Array.from({ length: n }, (_, i) => ({ rate: String(+(lo + i * st).toFixed(2)), limit: String(+(t / n).toFixed(2)) }))]);
  };
  const upd = (i: number, k: "rate" | "limit", x: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: x } : r)));
  return (
    <>
      <div className="mform">
        {!m && <label><span>Collateral</span><select className="input" value={token} onChange={(e) => setToken(e.target.value)}>{v.collaterals.map((c) => <option key={c.token.address} value={c.token.address}>{c.token.symbol}</option>)}</select></label>}
        {!m && <F label="Maturity" unit="UTC" type="datetime-local" value={when} onChange={setWhen} hint={maturity > now ? `in ${span(maturity - now)}` : undefined} />}
        <F label="Early exit penalty" unit="%" value={exit} onChange={setExit} /><F label="Grace period" unit="hours" value={grace} onChange={setGrace} /><F label="Smallest loan" unit={v.asset.symbol} value={min} onChange={setMin} placeholder="0" />
      </div>
      <div className="mform" style={{ paddingTop: 0 }}>
        <F label="Spread an amount" unit={v.asset.symbol} value={gen.total} onChange={(x) => setGen({ ...gen, total: x })} /><F label="From rate" unit="%" value={gen.lo} onChange={(x) => setGen({ ...gen, lo: x })} /><F label="To rate" unit="%" value={gen.hi} onChange={(x) => setGen({ ...gen, hi: x })} /><F label="Step" unit="%" value={gen.step} onChange={(x) => setGen({ ...gen, step: x })} /><div><button className="btn" onClick={spread}>Fill offers evenly</button></div>
      </div>
      <div className="scroll"><table className="tb la offers"><thead><tr><th>Fixed rate (%)</th><th>Limit at maturity ({v.asset.symbol})</th><th></th></tr></thead><tbody>
        {rows.map((r, i) => <tr key={i}><td><input aria-label="Rate" inputMode="decimal" value={r.rate} disabled={Boolean(r.old)} onChange={(e) => upd(i, "rate", e.target.value)} /></td><td><input aria-label="Limit" inputMode="decimal" value={r.limit} onChange={(e) => upd(i, "limit", e.target.value)} /></td><td>{r.old ? <><button className="sbtn" onClick={() => upd(i, "limit", "0")}>Close</button> {r.old.borrowed === Z && <button className="sbtn r" onClick={() => { add(changeCall(v, "controller", "removeBorrowConfig", [token, maturity, r.old!.rate], `Remove the ${r.old!.rate / 100}% offer`)); done(); }}>Remove</button>}</> : <button className="sbtn" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button>}</td></tr>)}
      </tbody></table></div>
      <div className="mact" style={{ paddingTop: 12 }}><button className="btn" onClick={() => setRows([...rows, { rate: "", limit: "" }])}>Add an offer</button><button className="btn btn-primary" disabled={errs.length > 0 || !filled.length} onClick={save}>Add to changes</button><button className="btn" onClick={done}>Cancel</button>{filled.length > 0 && errs[0] && <span className="err">{errs[0]}</span>}</div>
    </>
  );
}

/** What a loan looks like after a price move, with the vault's own rules. */
function LoanCheck({ v }: { v: Vault }) {
  const [f, setF] = useState({ i: 0, coll: "1000", debt: "700", drop: "10" });
  const c = v.collaterals[f.i];
  if (!c) return null;
  const price = c.feed.price ?? 0, dp = v.debtFeed.price ?? 0;
  const debt = num(f.debt) * dp, coll = num(f.coll) * price, drop = num(f.drop) / 100;
  const ltv = debt / coll, then = debt / (coll * (1 - drop));
  const state = (x: number) => (x * 10000 > c.lltv ? ["Can be liquidated in full", "r"] : x * 10000 > c.softLltv ? ["Soft liquidation stage", "a"] : x * 10000 > c.ltv ? ["Safe, but cannot borrow more", "a"] : ["Healthy", "g"]);
  const row = (l: string, x: number) => <Kv k={l} v={Number.isFinite(x) ? <>{pct(x, 1)} <span className={`tag ${state(x)[1]}`}>{state(x)[0]}</span></> : "—"} />;
  return (
    <div className="card posc"><div className="mhead"><div><h2>Loan check</h2><p>Test your LTV levels against a price move. Nothing is sent.</p></div></div>
      <div className="mform"><label><span>Collateral</span><select className="input" value={f.i} onChange={(e) => setF({ ...f, i: Number(e.target.value) })}>{v.collaterals.map((x, i) => <option key={x.token.address} value={i}>{x.token.symbol}</option>)}</select></label><F label="Amount deposited" unit={c.token.symbol} value={f.coll} onChange={(x) => setF({ ...f, coll: x })} /><F label="Amount borrowed" unit={v.asset.symbol} value={f.debt} onChange={(x) => setF({ ...f, debt: x })} /><F label="Collateral price falls by" unit="%" value={f.drop} onChange={(x) => setF({ ...f, drop: x })} /></div>
      {row("LTV now", ltv)}{row("LTV after the fall", then)}<Kv k="Fall that reaches the liquidation LTV" v={Number.isFinite(ltv) && ltv * 10000 < c.lltv ? pct(1 - ltv / (c.lltv / 10000), 1) : "Already there"} />
    </div>
  );
}

// ---- routing ----
export function Routing({ v }: { v: Vault }) {
  const { data: b } = useBackend();
  const client = useClient();
  const add = useAdd();
  const [w, setW] = useState<Record<string, string>>({});
  const [extra, setExtra] = useState<{ address: Address; name: string }[]>([]);
  const [addr, setAddr] = useState("");
  const [msg, setMsg] = useState("");
  const live = v.subVaults, rows = [...live.map((s) => ({ address: s.address, name: s.name, now: s as typeof s | undefined })), ...extra.map((e) => ({ ...e, now: undefined }))];
  const val = (r: (typeof rows)[number]) => w[r.address] ?? String(r.now?.weight ?? "");
  const total = rows.filter((r) => r.now?.active !== false).reduce((s, r) => s + (num(val(r)) || 0), 0);
  const suggested = (b?.subVaults ?? []).filter((s) => (!s.debtAddress || isAddressEqual(s.debtAddress, v.asset.address)) && !rows.some((r) => r.address.toLowerCase() === s.address.toLowerCase()));
  const addRow = async (a: string, name?: string) => {
    setMsg("");
    const [asset, n] = await many(client, ["asset", "name"].map((functionName) => ({ address: a as Address, abi: vaultAbi, functionName })));
    if (!asset) return setMsg("That address is not a vault on Monad.");
    if (!isAddressEqual(asset, v.asset.address)) return setMsg(`That vault does not use ${v.asset.symbol}.`);
    setExtra((x) => [...x, { address: a as Address, name: name ?? n ?? a }]); setAddr("");
  };
  const changed = rows.filter((r) => num(val(r)) !== (r.now?.weight ?? NaN));
  const valid = total === 100 && rows.every((r) => Number.isInteger(num(val(r))) && num(val(r)) > 0);
  const save = () => {
    const sorted = [...changed].sort((x, y) => (num(val(x)) - (x.now?.weight ?? 0)) - (num(val(y)) - (y.now?.weight ?? 0)));
    add(sorted.map((r) => (r.now ? changeCall(v, "vault", "setSubVaultWeight", [r.address, BigInt(num(val(r)))], `Set ${r.name} weight to ${val(r)}`) : changeCall(v, "vault", "addSubVault", [{ vault: r.address, weight: BigInt(num(val(r))), active: true }], `Add ${r.name}, weight ${val(r)}`))));
    setW({}); setExtra([]);
  };
  return (
    <div className="mgap"><div className="card">
      <div className="mhead"><div><h2>Where idle {v.asset.symbol} earns</h2><p>Weights are whole numbers that add up to 100.</p></div><span className={`tag ${total === 100 ? "g" : "a"}`}>Total {total}</span></div>
      {rows.length ? <div className="scroll"><table className="tb stack la"><thead><tr><th>Destination</th><th>Holds</th><th>Can pay out now</th><th>Weight</th><th></th></tr></thead><tbody>
        {rows.map((r) => <tr key={r.address}><td>{r.name} <Addr a={r.address} />{!r.now && <span className="tag v">New</span>}{r.now && !r.now.active && <span className="tag">Off</span>}</td><td data-l="Holds">{r.now ? fa(r.now.assets, v.asset.decimals, v.asset.symbol) : "—"}</td><td data-l="Can pay out">{r.now?.liquidity !== undefined ? fa(r.now.liquidity, v.asset.decimals, v.asset.symbol) : "—"}</td><td data-l="Weight"><input aria-label={`Weight for ${r.name}`} inputMode="numeric" value={val(r)} onChange={(e) => setW({ ...w, [r.address]: e.target.value })} /></td><td>{r.now ? <><button className="sbtn" onClick={() => add(changeCall(v, "vault", "setSubVaultStatus", [r.address, !r.now!.active], `Turn ${r.name} ${r.now!.active ? "off" : "on"}`))}>Turn {r.now.active ? "off" : "on"}</button> <button className="sbtn r" onClick={() => add(changeCall(v, "vault", "removeSubVault", [r.address], `Remove ${r.name}`))}>Remove</button></> : <button className="sbtn" onClick={() => setExtra(extra.filter((e) => e.address !== r.address))}>Remove</button>}</td></tr>)}
      </tbody></table></div> : <Empty><b>No destinations yet.</b>Idle {v.asset.symbol} stays in the vault and earns nothing.</Empty>}
      <div className="mact" style={{ paddingTop: 14 }}><button className="btn btn-primary" disabled={!changed.length || !valid} onClick={save}>Add to changes</button>{changed.length > 0 && !valid && <span className="err">{total !== 100 ? `Weights add up to ${total}, not 100` : "Every weight must be a whole number above 0"}</span>}</div>
    </div>
      <div className="card"><div className="mhead"><h2>Add a destination</h2></div>
        {suggested.map((s) => <div className="pend" key={s.address}><span>{s.name} <Addr a={s.address} /></span><span>{s.apy ? <span className="green">{nf(s.apy)}% APY </span> : null}<button className="sbtn" onClick={() => addRow(s.address, s.name)}>Add</button></span></div>)}
        <div className="open-by"><input value={addr} onChange={(e) => setAddr(e.target.value)} placeholder={`Any ${v.asset.symbol} vault 0x…`} aria-label="Destination address" spellCheck={false} /><button className="sbtn" disabled={!isAddress(addr.trim())} onClick={() => addRow(addr.trim())}>Add</button></div>{msg && <p className="note note-warn" style={{ margin: "0 16px 14px" }}>{msg}</p>}
      </div></div>
  );
}

// ---- fees, caps, pause, ownership ----
function One({ v, title, now, fields, make }: { v: Vault; title: string; now: string; fields: { k: string; label: string; unit?: string; init: string; check: (s: string) => boolean }[]; make: (f: Record<string, string>) => Call }) {
  const add = useAdd();
  const [f, setF] = useState<Record<string, string>>(Object.fromEntries(fields.map((x) => [x.k, x.init])));
  return <div className="card"><div className="mhead"><h2>{title}</h2><span className="mute small">Now: {now}</span></div><div className="mform">{fields.map((x) => <F key={x.k} label={x.label} unit={x.unit} value={f[x.k]} onChange={(s) => setF({ ...f, [x.k]: s })} bad={Boolean(f[x.k]) && !x.check(f[x.k]) && "Not valid"} />)}</div><div className="mact"><button className="btn btn-primary" disabled={!fields.every((x) => x.check(f[x.k]))} onClick={() => add(make(f))}>Add to changes</button></div><span hidden>{v.address}</span></div>;
}
export function Settings({ v }: { v: Vault }) {
  const add = useAdd();
  const d = v.asset.decimals, s = v.asset.symbol;
  const isA = (x: string) => isAddress(x.trim()) && x.trim() !== zeroAddress, isB = (x: string) => bps(x) !== undefined, isN = (x: string) => amount(x, d) !== undefined;
  const to = (x: Address) => (x === zeroAddress ? v.owner : x);
  const fee = (title: string, which: Which, fn: string, now: { bps: number; to: Address }) => <One v={v} title={title} now={`${now.bps / 100}%`} fields={[{ k: "p", label: "Fee", unit: "%", init: String(now.bps / 100), check: isB }, { k: "a", label: "Paid to", init: to(now.to), check: isA }]} make={(f) => changeCall(v, which, fn, [{ feeBps: bps(f.p), vault: f.a.trim() }], `${title} ${f.p}%`)} />;
  const pause = (which: Which, on: boolean, name: string, what: string) => <div className="pend"><span>{name} {on ? <span className="tag r">Paused</span> : <span className="tag g">Running</span>}<br /><small className="mute">{what}</small></span><button className={`sbtn ${on ? "" : "r"}`} onClick={() => add({ to: which === "vault" ? v.address : v.controller, data: encodeFunctionData({ abi: abiOf(which), functionName: on ? "unpause" : "pause" }), label: `${on ? "Unpause" : "Pause"} the ${name.toLowerCase()}`, which })}>{on ? "Unpause" : "Pause"}</button></div>;
  return (
    <div className="cgrid" style={{ marginTop: 0 }}>
      {fee("Performance fee", "vault", "setPerfFee", v.perfFee)}{fee("Management fee", "vault", "setMgtFee", v.mgtFee)}{fee("Controller management fee", "controller", "setMgtFee", v.ctrlMgtFee)}
      <One v={v} title="Early exit fees" now={v.earlyExitTo === zeroAddress ? "Not set" : "Set"} fields={[{ k: "a", label: "Paid to", init: to(v.earlyExitTo), check: isA }]} make={(f) => changeCall(v, "controller", "setEarlyExitFeeVault", [f.a.trim()], "Early exit fee receiver")} />
      <One v={v} title="Deposit cap" now={cap(v.depositCap, v)} fields={[{ k: "n", label: "Most the vault accepts", unit: s, init: v.depositCap < maxUint256 / BigInt(2) ? formatUnits(v.depositCap, d) : "", check: isN }]} make={(f) => changeCall(v, "vault", "setDepositCap", [amount(f.n, d)], `Deposit cap ${f.n} ${s}`)} />
      <One v={v} title="Soft liquidation delay" now={v.softLiqDelay ? span(v.softLiqDelay) : "Not set"} fields={[{ k: "m", label: "Delay", unit: "minutes", init: String(v.softLiqDelay / 60 || 60), check: (x) => num(x) > 0 }]} make={(f) => changeCall(v, "controller", "setSoftLiqDelay", [BigInt(Math.round(num(f.m) * 60))], `Soft liquidation delay ${f.m} minutes`)} />
      <div className="card"><div className="mhead"><h2>Pause</h2></div>{pause("vault", v.paused, "Vault", "Stops deposits and withdrawals")}{pause("controller", v.controllerPaused, "Controller", "Stops borrowing and repaying")}</div>
      <Owner v={v} />
    </div>
  );
}
function Owner({ v }: { v: Vault }) {
  const add = useAdd();
  const [a, setA] = useState("");
  const [sure, setSure] = useState(false);
  return <div className="card card-danger"><div className="mhead"><h2>Ownership</h2></div><div className="mform"><F wide label="New owner" value={a} onChange={(x) => { setA(x); setSure(false); }} bad={addrBad(a)} hint="Moves both contracts. There is no second step to accept, so a wrong address loses the vault." /></div><label className="check" style={{ margin: "0 16px 12px" }}><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />I have checked this address on Monad</label><div className="mact"><button className="btn btn-danger" disabled={!isAddress(a.trim()) || !sure} onClick={() => add([changeCall(v, "controller", "transferOwnership", [a.trim()], "Move controller ownership"), changeCall(v, "vault", "transferOwnership", [a.trim()], "Move vault ownership")])}>Add to changes</button></div></div>;
}

// ---- timelocks ----
type Sub = { user: Address; data: Hex; executableAt: string; expiresAt: string; blockTimestamp: string };
type Logs = { submitted: Sub[]; accepted: { data: Hex; blockTimestamp: string }[]; revoked: { data: Hex; blockTimestamp: string }[] };
export function usePending(v?: Vault) {
  const client = useClient();
  const sent = useMonad((s) => s.sent);
  return useQuery({
    queryKey: ["pending", v?.address, sent.length], enabled: Boolean(v), refetchInterval: 20_000,
    queryFn: async () => {
      let indexed = true;
      const seen = new Map<string, { which: Which; data: Hex; by: Address }>();
      for (const which of ["vault", "controller"] as const) {
        const logs = await indexer<Logs>("timelocks", which === "vault" ? v!.address : v!.controller).catch(() => { indexed = false; return undefined; });
        for (const x of logs?.submitted ?? []) { const data = (x.data.startsWith("0x") ? x.data : `0x${x.data}`).toLowerCase() as Hex; seen.set(which + data + x.user.toLowerCase(), { which, data, by: x.user }); }
      }
      // Changes sent from this browser show even when the indexer is behind.
      for (const s of sent) if (isAddressEqual(s.vault, v!.address)) seen.set(s.which + s.data.toLowerCase() + s.by.toLowerCase(), { which: s.which, data: s.data, by: s.by });
      const list = [...seen.values()];
      const r = await many(client, list.flatMap((x) => ["executableAt", "expiresAt"].map((functionName) => ({ address: x.which === "vault" ? v!.address : v!.controller, abi: abiOf(x.which), functionName, args: [lockKey(x.data, x.by)] }))));
      return { indexed, items: list.map((x, i) => ({ ...x, at: Number(r[i * 2] ?? 0), ends: Number(r[i * 2 + 1] ?? 0) })).filter((x) => x.at > 0).sort((a, b) => a.at - b.at) };
    },
  });
}
export function Timelocks({ v }: { v: Vault }) {
  const add = useAdd();
  const now = useNow(5);
  const { address } = useAccount();
  const { data: me } = useMe(v);
  const p = usePending(v);
  const [edit, setEdit] = useState<{ i: number; h: string }>();
  const admin = Boolean(address && (isAddressEqual(address, v.owner) || me?.isManager));
  const low = LOCKS.filter((l) => l.suggested > (v.delays[`${l.which}:${l.fn}`] ?? 0) && l.suggested <= v.maxDelay);
  const setDelay = (l: (typeof LOCKS)[number], sec: number): Call => {
    const up = sec > (v.delays[`${l.which}:${l.fn}`] ?? 0);
    return changeCall(v, l.which, up ? "increaseTimelock" : "decreaseTimelock", [selectorOf(l.which, l.fn), BigInt(sec)], `${l.label}: ${span(sec)}`);
  };
  return (
    <div className="mgap">
      <div className="card">
        <div className="mhead"><h2>Pending changes</h2></div>
        {p.data?.items.map((x) => {
          const d = describeCall(x.which, x.data, v), to = x.which === "vault" ? v.address : v.controller, ready = now >= x.at, gone = x.ends > 0 && now > x.ends, own = Boolean(address && isAddressEqual(address, x.by));
          return <div className="pend" key={x.which + x.data + x.by}><span><b style={{ fontWeight: 500 }}>{d.title}</b> <span className="mute">{d.detail}</span><br /><small className="mute">Submitted by <Addr a={x.by} />{gone ? "Expired" : ready ? (x.ends ? `Execute within ${span(x.ends - now)}` : "Ready") : `Ready in ${span(x.at - now)}`}</small></span><span className="tl-buttons" style={{ margin: 0 }}><span className={`tag ${gone ? "r" : ready ? "g" : "a"}`}>{gone ? "Expired" : ready ? "Ready" : "Waiting"}</span><button className="sbtn p" disabled={!ready || gone} title={own ? "" : "Must be sent by the address that submitted it"} onClick={() => add({ to, data: x.data, label: `Execute: ${d.title}`, note: own ? undefined : "Must be sent by the address that submitted it", which: x.which })}>Execute</button><button className="sbtn r" disabled={!own && !admin} onClick={() => add({ to, data: own ? encodeFunctionData({ abi: vaultAbi, functionName: "revoke", args: [x.data] }) : encodeFunctionData({ abi: vaultAbi, functionName: "revoke", args: [x.data, x.by] }), label: `Revoke: ${d.title}`, which: x.which })}>Revoke</button></span></div>;
        })}
        {!p.data?.items.length && <Empty><b>{p.isPending ? "Loading…" : "Nothing is waiting."}</b></Empty>}
        {p.data && !p.data.indexed && <p className="note note-warn" style={{ margin: "0 16px 14px" }}>Spine&apos;s indexer did not answer. Only changes submitted from this browser are shown.</p>}
      </div>
      <div className="card">
        <div className="mhead"><div><h2>Delays</h2><p>Raise these last, after setup is finished.</p></div><button className="btn btn-primary" disabled={!low.length} onClick={() => add(low.map((l) => setDelay(l, l.suggested)))}>Use suggested delays</button></div>
        <div className="scroll"><table className="tb stack la"><thead><tr><th>Setting</th><th>Contract</th><th>Delay now</th><th>Suggested</th><th></th></tr></thead><tbody>
          {LOCKS.map((l, i) => { const cur = v.delays[`${l.which}:${l.fn}`] ?? 0, win = v.windows[`${l.which}:${l.fn}`] ?? 0; return <tr key={l.which + l.fn}><td>{l.label}</td><td data-l="Contract">{l.which === "vault" ? "Vault" : "Controller"}</td><td data-l="Delay now">{span(cur)}{win > 0 && <small className="mute"> · {span(win)} to execute</small>}</td><td data-l="Suggested" className="mute">{span(l.suggested)}</td><td>{l.fn === "increaseTimelock" ? null : edit?.i === i ? <><input aria-label="Hours" placeholder="hours" value={edit.h} onChange={(e) => setEdit({ i, h: e.target.value })} /> <button className="sbtn p" disabled={!(num(edit.h) >= 0) || Math.round(num(edit.h) * 3600) === cur || num(edit.h) * 3600 > v.maxDelay} onClick={() => { add(setDelay(l, Math.round(num(edit.h) * 3600))); setEdit(undefined); }}>Add</button></> : <button className="sbtn" onClick={() => setEdit({ i, h: String(cur / 3600) })}>Edit</button>}</td></tr>; })}
        </tbody></table></div>
      </div>
    </div>
  );
}
