"use client";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useEffect, useRef, useState } from "react";
import { encodeFunctionData, erc20Abi, erc4626Abi, formatUnits, isAddress, isAddressEqual, maxUint256, zeroAddress, type Address, type Hex } from "viem";
import { useAccount } from "wagmi";
import { SearchBox } from "@/components/spine/bits";
import { Empty, fa, Kv, Meter, nf, pct } from "@/components/spine/kit";
import { Addr, Bar, fetchJson, indexer, LoadingRows, More, TokenIcon, useBackend, useClient, useMe, useMonad, useNow } from "./app";
import { AAVE, aavePoolAbi, abiOf, ASSETS, changeCall, DEBT_FEED_HEARTBEAT, describeCall, feedStale, gateAbi, LOCKS, lockKey, many, minOf, readTokens, PRESETS, selectorOf, span, vaultAbi, type Call, type Collateral, type Market, type MorphoVault, type Offer, type Preset, type Vault, type Which } from "./core";
import { Borrowers, FeedCard, RewardTokens, Roles, Suppliers } from "./extra";
import { useNetApy } from "./apy";
import { History } from "./history";
import { DepthChart } from "./depth";
import { Allocation } from "./pie";
import { addrBad, amount, bps, F, num, utc } from "./form";

const Z = BigInt(0);
const day = (t: number) => new Date(t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const cap = (x: bigint, v: Vault) => (x >= maxUint256 / BigInt(2) ? "No limit" : fa(x, v.asset.decimals, v.asset.symbol));

export function Overview({ v }: { v: Vault }) {
  const now = useNow();
  return (
    <div className="mgap">
      <div className="card"><History v={v} borrowed /></div>
      <div className="card"><div className="mhead"><h2>Allocation</h2></div><Allocation v={v} /></div>
      <Borrowers vaults={[v]} />
      <Suppliers v={v} />
      <RewardTokens v={v} />
      <div className="card"><div className="mhead"><h2>Details</h2></div>
        <div className="facts">
          <Roles v={v} />
          <div><h3>Settings</h3>
            <Kv k="Deposit cap" v={cap(v.depositCap, v)} /><Kv k="Performance fee" v={`${v.perfFee.bps / 100}%`} /><Kv k="Management fee" v={`${v.mgtFee.bps / 100}%`} />
            <Kv k="Soft liquidation delay" v={v.softLiqDelay ? span(v.softLiqDelay) : "Not set"} /><Kv k="Longest delay allowed" v={span(v.maxDelay)} />{v.badDebt > Z && <Kv k="Bad debt" v={<span className="red">{fa(v.badDebt, v.asset.decimals, v.asset.symbol)}</span>} />}
          </div>
          <div className="wide"><h3>Price feeds</h3>
            {[{ s: v.asset.symbol, f: v.debtFeed }, ...v.collaterals.map((c) => ({ s: c.token.symbol, f: c.feed }))].map(({ s, f }) => <Kv key={s} k={s} v={<>{f.price ? `$${nf(f.price, 4)}` : "—"} <span className={feedStale(f, now) ? "red" : "mute"}>{f.updatedAt ? `${span(Math.max(1, now - f.updatedAt))} old, limit ${span(f.heartbeat)}` : "no price"}</span></>} />)}
          </div>
        </div>
      </div>
    </div>
  );
}

const useAdd = () => useMonad((s) => s.add);

// ---- creditbooks ----
export function Credit({ v }: { v: Vault }) {
  const [edit, setEdit] = useState<Collateral | "new">();
  const [mk, setMk] = useState<"new">();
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
        <div className="mhead"><h2>Markets</h2><button className="btn" disabled={!v.collaterals.length} onClick={() => setMk(mk ? undefined : "new")}>Create market</button></div>
        {mk && <MarketForm v={v} done={() => setMk(undefined)} />}
        <Markets v={v} now={now} />
      </div>
      <LoanCheck v={v} />
    </div>
  );
}

/** One row a market, as in Spine's app. A row opens to its offers, and Edit changes them in the same place. */
function Markets({ v, now }: { v: Vault; now: number }) {
  const [open, setOpen] = useState<{ key: string; edit: boolean }>();
  const d = v.asset.decimals, s = v.asset.symbol;
  const list = [...v.markets].sort((a, b) => Number(a.maturity <= now) - Number(b.maturity <= now) || a.maturity - b.maturity);
  if (!list.length) return <Empty><b>No markets yet.</b></Empty>;
  return (
    <div className="scroll"><table className="tb stack la mkts"><thead><tr><th>Collateral</th><th>Maturity</th><th>Rates</th><th>Offered</th><th>Lent out</th><th>Used</th><th></th></tr></thead><tbody>
      {list.map((m) => {
        const live = m.offers.filter((o) => o.limit > Z || o.borrowed > Z), on = open?.key === m.key, ended = m.maturity <= now;
        const offered = live.reduce((t, o) => t + o.limit, Z), lent = live.reduce((t, o) => t + o.borrowed, Z), used = offered > Z ? Number(lent) / Number(offered) : 0;
        const flip = () => setOpen(on && !open.edit ? undefined : { key: m.key, edit: false });
        return (
          <Fragment key={m.key}>
            <tr className={`lnk${on ? " on" : ""}${ended ? " past" : ""}`} onClick={flip}>
              <td><button className="asset" aria-expanded={on} onClick={(e) => { e.stopPropagation(); flip(); }}><TokenIcon t={m.collateral.token} z={28} />{m.collateral.token.symbol}</button></td>
              <td data-l="Maturity">{day(m.maturity)}{ended ? <span className="tag a">Ended</span> : <small>{span(m.maturity - now)} left</small>}</td>
              <td data-l="Rates" className="green">{live.length ? (live.length > 1 ? `${live[0].rate / 100}–${live[live.length - 1].rate / 100}%` : `${live[0].rate / 100}%`) : <span className="mute">Closed</span>}</td>
              <td data-l="Offered">{fa(offered, d, s)}</td><td data-l="Lent out">{lent > Z ? fa(lent, d, s) : `0 ${s}`}</td><td data-l="Used"><Meter f={used} />{pct(used, 0)}</td>
              <td><button className="sbtn" onClick={(e) => { e.stopPropagation(); setOpen(on && open.edit ? undefined : { key: m.key, edit: true }); }}>Edit</button></td>
            </tr>
            {on && <tr className="more"><td colSpan={7}>{open.edit ? <MarketForm key={m.key} v={v} m={m} done={() => setOpen(undefined)} /> : (
              <div className="mk-open">
                {!ended && offered > Z ? <DepthChart v={v} m={m} now={now} /> : <span />}
                <table className="tb la"><thead><tr><th>Rate</th><th>Limit</th><th>Lent out</th></tr></thead><tbody>{(live.length ? live : m.offers).map((o) => <tr key={o.rate}><td className="green">{o.rate / 100}%</td><td>{o.limit > Z ? fa(o.limit, d, s) : "Closed"}</td><td>{o.borrowed > Z ? fa(o.borrowed, d, s) : "0"}</td></tr>)}</tbody></table>
              </div>
            )}</td></tr>}
          </Fragment>
        );
      })}
    </tbody></table></div>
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
  const preset = PRESETS.find((a) => a.address.toLowerCase() === f.token.toLowerCase());
  const known = feed.data?.oracles[0] ?? preset?.feed ?? (std && !feed.isLoading ? { address: std.feed, heartBeat: DEBT_FEED_HEARTBEAT } : undefined);
  const t = useQuery({ queryKey: ["tok", f.token], enabled: isAddress(f.token), queryFn: async () => (await readTokens(client, [f.token as Address], b))[f.token.toLowerCase()] });
  const [ltv, soft, lltv, pen] = [bps(f.ltv), bps(f.soft), bps(f.lltv), bps(f.pen)];
  const limit = f.limit.trim() ? amount(f.limit, v.asset.decimals) : c && c.borrowLimit >= maxUint256 / BigInt(2) ? maxUint256 : undefined, hb = num(f.hb);
  const order = ltv !== undefined && soft !== undefined && lltv !== undefined && !(ltv < soft && soft < lltv && lltv < 10000) && "Use max below soft below liquidation";
  const penBad = pen === 0 ? "Must be above 0" : pen !== undefined && lltv !== undefined && lltv * (10000 + pen) >= 100_000_000 && "Too high for this liquidation LTV: together they must stay under 100%";
  const hbBad = f.hb && !(Number.isInteger(hb) && hb > 0) ? "Whole seconds" : known && hb < known.heartBeat ? `Shorter than the feed's own ${known.heartBeat}` : false;
  const ok = isAddress(f.token) && isAddress(f.feed) && ltv && soft && lltv && pen && !penBad && !order && limit && limit > Z && hb > 0 && !(f.hb && !(Number.isInteger(hb) && hb > 0));
  const morpho = useQuery({ queryKey: ["morpho-markets"], enabled: !c, staleTime: 300_000, queryFn: async () => (await fetchJson<{ markets: Record<string, { loan: string; collateral: number | null; available: number | null; used: number; rate: number }> }>("/monad/api/markets")).markets });
  const pick = (p: Preset) => setF({ token: p.address, feed: p.feed.address, hb: String(p.feed.heartBeat), ltv: String(p.ltv), soft: String(p.soft), lltv: String(p.lltv), pen: String(p.pen), limit: "" });
  const offer = PRESETS.filter((p) => ![v.asset.address, ...v.collaterals.map((x) => x.token.address)].some((x) => isAddressEqual(x, p.address)));
  return (
    <>
      {!c && offer.length > 0 && <>
        <div className="fit"><table className="tb stack la"><thead><tr><th>Token</th><th>Collateral on Morpho</th><th>Available there</th><th>Rate there</th><th>Max / soft / liquidation LTV</th><th></th></tr></thead><tbody>
          {offer.map((p) => { const m = morpho.data?.[p.market?.toLowerCase() ?? ""], usd = (x?: number | null) => (x === undefined || x === null ? "—" : `$${nf(x, 0)}`); return <tr key={p.address}><td><span className="asset"><TokenIcon t={{ symbol: p.symbol, icon: p.iconUrl || undefined }} z={24} /><span>{p.symbol}<br /><Addr a={p.address} /></span></span></td><td data-l="Collateral">{usd(m?.collateral)}</td><td data-l="Available">{usd(m?.available)}{m && <><br /><small className="mute">{m.loan}</small></>}</td><td data-l="Rate">{m ? `${nf(m.rate * 100)}%` : "—"}{m && <><br /><small className="mute">{pct(m.used, 0)} used</small></>}</td><td data-l="LTVs">{p.ltv}% / {p.soft}% / {p.lltv}%{p.note && <><br /><small className="mute">{p.note}</small></>}</td><td><button className="sbtn p" onClick={() => pick(p)}>Use</button></td></tr>; })}
        </tbody></table></div>
        <p className="note" style={{ margin: "12px 16px 0" }}>Use fills in everything except the borrow limit. Liquidation LTV and penalty match the Morpho market unless a row says otherwise. Morpho has no max or soft LTV, so those are suggestions to review.</p>
      </>}
      <div className="mform">
        {!c && <div className="wide"><span>Other token</span><div className="tl-buttons" style={{ margin: 0 }}>{(b?.tokens ?? []).filter((x) => x.address.toLowerCase() !== v.asset.address.toLowerCase() && !PRESETS.some((p) => p.address.toLowerCase() === x.address.toLowerCase())).map((x) => <button key={x.address} className={`btn ${x.address.toLowerCase() === f.token.toLowerCase() ? "btn-primary" : ""}`} onClick={() => set("token")(x.address)}>{x.symbol}</button>)}</div></div>}
        {!c && <F wide label="Token address" value={f.token} onChange={set("token")} bad={addrBad(f.token)} hint={t.data ? `${t.data.symbol}, ${t.data.decimals} decimals` : undefined} />}
        <F wide label="Price feed" value={f.feed} onChange={set("feed")} bad={addrBad(f.feed)} hint={known && known.address.toLowerCase() !== f.feed.toLowerCase() ? <button className="link" onClick={() => setF((y) => ({ ...y, feed: known.address, hb: String(known.heartBeat) }))}>Use the known feed for this token</button> : undefined} />
        <F label="Heartbeat" unit="seconds" value={f.hb} onChange={set("hb")} bad={hbBad} /><F label="Max LTV" unit="%" value={f.ltv} onChange={set("ltv")} /><F label="Soft liquidation LTV" unit="%" value={f.soft} onChange={set("soft")} bad={order} /><F label="Liquidation LTV" unit="%" value={f.lltv} onChange={set("lltv")} />
        <F label="Liquidation penalty" unit="%" value={f.pen} onChange={set("pen")} bad={penBad} /><F label="Borrow limit" unit={v.asset.symbol} value={f.limit} onChange={set("limit")} hint={c && c.borrowLimit >= maxUint256 / BigInt(2) ? "Leave blank for no limit" : "Across all its markets"} />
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
  const [gen, setGen] = useState({ total: "", lo: "", hi: "", step: "0.5", shape: "even" });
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
  // The contract sets the early exit penalty and grace period when an offer is made, and ignores later edits to them without an error.
  // So an offer nobody has borrowed from is taken down and put back with the new terms. One with loans keeps its terms.
  const terms = Boolean(o0 && (eb !== o0.earlyExit || gs !== o0.grace)), again = parsed.filter((r) => terms && r.old && r.old.borrowed === Z && r.l !== undefined && r.l > Z), stuck = terms ? parsed.filter((r) => r.old && r.old.borrowed > Z) : [];
  const later = terms && again.length > 0 && (v.delays["controller:addBorrowConfigs"] ?? 0) > (v.delays["controller:removeBorrowConfig"] ?? 0);
  const save = () => {
    const sym = v.collaterals.find((c) => c.token.address === token)?.token.symbol ?? "";
    const calls: Call[] = [];
    const fresh = parsed.filter((r) => !r.old && r.l! > Z);
    again.forEach((r) => calls.push(changeCall(v, "controller", "removeBorrowConfig", [token, maturity, r.old!.rate], `Take down the ${r.old!.rate / 100}% ${sym} offer to change its terms`)));
    if (again.length) calls.push(changeCall(v, "controller", "addBorrowConfigs", [again.map((r) => cfg(r.old!.rate, r.l!))], `Put back ${again.length} ${sym} offer${again.length > 1 ? "s" : ""}: ${eb! / 100}% early exit, ${gs / 3600} hours grace`));
    parsed.filter((r) => r.old && !again.includes(r) && (r.l !== r.old.limit || mn !== r.old.min)).forEach((r) => calls.push(changeCall(v, "controller", "setBorrowConfig", [cfg(r.old!.rate, r.l!)], r.l === Z ? `Close the ${r.old!.rate / 100}% ${sym} offer` : `Change the ${r.old!.rate / 100}% ${sym} offer`)));
    if (fresh.length) calls.push(changeCall(v, "controller", "addBorrowConfigs", [fresh.map((r) => cfg(r.b!, r.l!))], m ? `Add ${fresh.length} ${sym} offer${fresh.length > 1 ? "s" : ""}` : `Create ${sym} market, ${day(maturity)}`));
    if (calls.length) add(calls);
    done();
  };
  const spread = () => {
    const t = num(gen.total), lo = num(gen.lo), hi = num(gen.hi), st = num(gen.step);
    if (!(t > 0 && lo > 0 && hi >= lo && st > 0) || (hi - lo) / st > 40) return;
    const n = Math.floor((hi - lo) / st + 1e-9) + 1;
    // The same three shapes as Spine's app.
    const w = Array.from({ length: n }, (_, i) => (gen.shape === "high" ? (i + 1) ** 2 : gen.shape === "middle" ? Math.exp(-Math.abs(i - (n - 1) / 2) / (n / 4)) : 1));
    const sum = w.reduce((a, b) => a + b, 0);
    setRows([...rows.filter((r) => r.old), ...w.map((x, i) => ({ rate: String(+(lo + i * st).toFixed(2)), limit: String(+((t * x) / sum).toFixed(2)) }))]);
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
        <F label="Spread an amount" unit={v.asset.symbol} value={gen.total} onChange={(x) => setGen({ ...gen, total: x })} /><F label="From rate" unit="%" value={gen.lo} onChange={(x) => setGen({ ...gen, lo: x })} /><F label="To rate" unit="%" value={gen.hi} onChange={(x) => setGen({ ...gen, hi: x })} /><F label="Step" unit="%" value={gen.step} onChange={(x) => setGen({ ...gen, step: x })} /><label><span>Shape</span><select className="input" value={gen.shape} onChange={(e) => setGen({ ...gen, shape: e.target.value })}><option value="even">Even</option><option value="high">More at high rates</option><option value="middle">More in the middle</option></select></label><div><button className="btn" onClick={spread}>Fill offers</button></div>
      </div>
      <div className="scroll"><table className="tb la offers"><thead><tr><th>Fixed rate (%)</th><th>Limit at maturity ({v.asset.symbol})</th><th></th></tr></thead><tbody>
        {rows.map((r, i) => <tr key={i}><td><input aria-label="Rate" inputMode="decimal" value={r.rate} disabled={Boolean(r.old)} onChange={(e) => upd(i, "rate", e.target.value)} /></td><td><input aria-label="Limit" inputMode="decimal" value={r.limit} onChange={(e) => upd(i, "limit", e.target.value)} /></td><td>{r.old ? <><button className="sbtn" onClick={() => upd(i, "limit", "0")}>Close</button> {r.old.borrowed === Z && <button className="sbtn r" onClick={() => { add(changeCall(v, "controller", "removeBorrowConfig", [token, maturity, r.old!.rate], `Remove the ${r.old!.rate / 100}% offer`)); done(); }}>Remove</button>}</> : <button className="sbtn" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button>}</td></tr>)}
      </tbody></table></div>
      {stuck.length > 0 && <p className="note note-warn" style={{ margin: "12px 16px 0" }}>{stuck.map((r) => `${r.old!.rate / 100}%`).join(", ")} already has loans, so it keeps its early exit penalty and grace period.</p>}
      {later && <p className="note note-warn" style={{ margin: "12px 16px 0" }}>These offers come down first and return when the timelock on adding offers ends.</p>}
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
  const row = (l: string, x: number) => <Kv k={l} v={Number.isFinite(x) ? <>{pct(x, 1)} <span className={state(x)[1] === "g" ? "mute" : `tag ${state(x)[1]}`}>{state(x)[0]}</span></> : "—"} />;
  return (
    <div className="card posc"><div className="mhead"><h2>Test a price drop</h2></div>
      <div className="mform"><label><span>Collateral</span><select className="input" value={f.i} onChange={(e) => setF({ ...f, i: Number(e.target.value) })}>{v.collaterals.map((x, i) => <option key={x.token.address} value={i}>{x.token.symbol}</option>)}</select></label><F label="Amount deposited" unit={c.token.symbol} value={f.coll} onChange={(x) => setF({ ...f, coll: x })} /><F label="Amount borrowed" unit={v.asset.symbol} value={f.debt} onChange={(x) => setF({ ...f, debt: x })} /><F label="Collateral price falls by" unit="%" value={f.drop} onChange={(x) => setF({ ...f, drop: x })} /></div>
      {row("LTV now", ltv)}{row("LTV after the fall", then)}<Kv k="Fall that reaches the liquidation LTV" v={Number.isFinite(ltv) && ltv * 10000 < c.lltv ? pct(1 - ltv / (c.lltv / 10000), 1) : "Already there"} />
    </div>
  );
}

// ---- routing ----
const MORPHO = { symbol: "Morpho", icon: "/logos/morpho.png" }, AAVE_IC = { symbol: "Aave", icon: AAVE.logo };
type Dest = MorphoVault & { closed?: string; from: typeof MORPHO; live?: boolean };
export function Routing({ v }: { v: Vault }) {
  const client = useClient();
  const add = useAdd();
  const [w, setW] = useState<Record<string, string>>({});
  const [extra, setExtra] = useState<{ address: Address; name: string }[]>([]);
  const live = v.subVaults, rows = [...live.map((s) => ({ address: s.address, name: s.name, now: s as typeof s | undefined })), ...extra.map((e) => ({ ...e, now: undefined }))];
  const val = (r: (typeof rows)[number]) => w[r.address] ?? String(r.now?.weight ?? "");
  const total = rows.filter((r) => r.now?.active !== false).reduce((s, r) => s + (num(val(r)) || 0), 0);
  const morpho = useQuery({
    queryKey: ["morpho", v.address, v.asset.address], staleTime: 60_000,
    queryFn: async () => {
      const { vaults } = await fetchJson<{ vaults: MorphoVault[] }>(`/monad/api/morpho?asset=${v.asset.address}`);
      // Some Morpho vaults only accept approved wallets. Ask each one whether it takes this vault.
      const gates = await many(client, vaults.flatMap((m) => ["canReceiveShares", "canSendAssets", "canSendShares", "canReceiveAssets"].map((functionName) => ({ address: m.address, abi: gateAbi, functionName, args: [v.address] }))));
      return vaults.map((m, i): Dest => ({ ...m, from: MORPHO, closed: gates.slice(i * 4, i * 4 + 4).includes(false) ? "Approval needed" : undefined }));
    },
  });
  const aave = useQuery({
    queryKey: ["aave", v.address, v.asset.address], staleTime: 60_000,
    queryFn: () => Promise.all(AAVE.markets.filter((m) => isAddressEqual(m.asset, v.asset.address)).map(async (m): Promise<Dest> => {
      const [asset, supplied, cash, room, reserve] = await many(client, [
        { address: m.address, abi: vaultAbi, functionName: "asset" }, { address: m.aToken, abi: erc20Abi, functionName: "totalSupply" },
        { address: m.asset, abi: erc20Abi, functionName: "balanceOf", args: [m.aToken] }, { address: m.address, abi: erc4626Abi, functionName: "maxDeposit", args: [v.address] },
        { address: AAVE.pool, abi: aavePoolAbi, functionName: "getReserveData", args: [m.asset] },
      ]);
      if (!asset || !isAddressEqual(asset, m.asset) || supplied === undefined || cash === undefined) throw new Error("Could not read Aave");
      const rate = reserve ? Number(reserve.currentLiquidityRate) / 1e27 : undefined;
      return { address: m.address, name: m.name, symbol: "Aave", total: String(supplied), withdrawable: String(minOf(cash, supplied)), apy: rate === undefined ? null : Math.expm1(rate), from: AAVE_IC, live: true, closed: room === Z ? "Full or paused" : undefined };
    })),
  });
  const dests = [...(aave.data ?? []), ...(morpho.data ?? [])];
  const ids = dests.map((m) => m.address.toLowerCase()).sort().join();
  const merkl = useQuery({
    queryKey: ["merkl", ids], enabled: Boolean(ids), staleTime: 300_000, placeholderData: (p) => p,
    queryFn: async () => (await fetchJson<{ rewards: Record<string, { apr: number; tokens: string[] }> }>(`/monad/api/merkl?vaults=${ids}`)).rewards,
  });
  const net = useNetApy([v]);
  const rate = (a: string) => {
    const m = dests.find((x) => x.address.toLowerCase() === a.toLowerCase());
    const own = m && m.apy !== null ? m.apy * 100 : net.rates?.[a.toLowerCase()], w = merkl.data?.[a.toLowerCase()] ?? net.rewards?.[a.toLowerCase()];
    if (own === undefined) return "—";
    return <><span className="green">{nf(own + (w?.apr ?? 0))}%</span>{w && w.apr >= 0.005 ? <><br /><small className="mute">{nf(own)}% + {nf(w.apr)}% {w.tokens.join(", ") || "rewards"}</small></> : merkl.error ? <><br /><small className="mute">Rewards not loaded</small></> : null}</>;
  };
  const waiting = morpho.isPending || aave.isPending, failed = [morpho.error && "Morpho", aave.error && "Aave"].filter(Boolean).join(" and ");
  const [find, setFind] = useState("");
  const isIn = (a: string) => rows.some((r) => r.address.toLowerCase() === a.toLowerCase());
  const onMorpho = (a: string) => morpho.data?.find((m) => m.address.toLowerCase() === a.toLowerCase());
  const offered = dests.filter((m) => !isIn(m.address) && `${m.name} ${m.symbol} ${m.address}`.toLowerCase().includes(find.trim().toLowerCase()));
  // A setup link can stage destinations: ?route=address:weight,… Only destinations offered below are taken.
  const staged = useRef(false);
  useEffect(() => {
    if (staged.current || waiting) return;
    staged.current = true;
    const want = (new URLSearchParams(location.search).get("route") ?? "").split(",").map((x) => x.split(":"));
    const ok = want.flatMap(([a, n]) => { const m = dests.find((x) => !x.closed && x.address.toLowerCase() === a.toLowerCase() && !v.subVaults.some((s) => isAddressEqual(s.address, x.address))); return m && /^\d{1,3}$/.test(n ?? "") ? [{ m, n }] : []; });
    if (!ok.length) return;
    setExtra(ok.map(({ m }) => ({ address: m.address, name: m.name })));
    setW(Object.fromEntries(ok.map(({ m, n }) => [m.address, n])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, v.subVaults]);
  // Morpho V2 vaults always report 0 for maxWithdraw, so use Morpho's own figure for them.
  const canPay = (r: (typeof rows)[number]) => { const m = onMorpho(r.address); return !r.now ? undefined : m ? minOf(r.now.assets, BigInt(m.withdrawable)) : r.now.liquidity === Z && r.now.assets > Z ? undefined : r.now.liquidity; };
  const changed = rows.filter((r) => num(val(r)) !== (r.now?.weight ?? NaN));
  const valid = total === 100 && rows.every((r) => Number.isInteger(num(val(r))) && num(val(r)) > 0);
  const save = () => {
    const sorted = [...changed].sort((x, y) => (num(val(x)) - (x.now?.weight ?? 0)) - (num(val(y)) - (y.now?.weight ?? 0)));
    add(sorted.map((r) => (r.now ? changeCall(v, "vault", "setSubVaultWeight", [r.address, BigInt(num(val(r)))], `Set ${r.name} weight to ${val(r)}`) : changeCall(v, "vault", "addSubVault", [{ vault: r.address, weight: BigInt(num(val(r))), active: true }], `Add ${r.name}, weight ${val(r)}`))));
    setW({}); setExtra([]);
  };
  return (
    <div className="mgap"><div className="card">
      <div className="mhead"><h2>Destinations</h2>{rows.length > 0 && <span className={`small ${total === 100 ? "mute" : "amber"}`}>Weights: {total} of 100</span>}</div>
      {rows.length ? <div className="fit"><table className="tb stack la"><thead><tr><th>Destination</th><th title="With rewards. Morpho rates are 7-day averages, Aave's and Euler's are the rates now.">APY</th><th>Holds</th><th>Can pay out now</th><th>Weight</th><th></th></tr></thead><tbody>
        {rows.map((r) => <tr key={r.address}><td><span className="asset">{dests.filter((m) => m.address.toLowerCase() === r.address.toLowerCase()).map((m) => <TokenIcon key={m.address} t={m.from} z={24} />)}{r.now?.logo && !dests.some((m) => m.address.toLowerCase() === r.address.toLowerCase()) && <TokenIcon t={{ symbol: r.name, icon: r.now.logo }} z={24} />}<span>{r.name}<br /><Addr a={r.address} /></span></span>{!r.now && <span className="tag">New</span>}{r.now && !r.now.active && <span className="tag">Off</span>}</td><td data-l="APY">{rate(r.address)}</td><td data-l="Holds">{r.now ? fa(r.now.assets, v.asset.decimals, v.asset.symbol) : "—"}</td><td data-l="Can pay out">{canPay(r) !== undefined ? fa(canPay(r)!, v.asset.decimals, v.asset.symbol) : "—"}</td><td data-l="Weight"><input aria-label={`Weight for ${r.name}`} inputMode="numeric" value={val(r)} onChange={(e) => setW({ ...w, [r.address]: e.target.value })} /></td><td>{r.now ? <More label={`More for ${r.name}`} items={[{ text: `Turn ${r.now.active ? "off" : "on"}`, go: () => add(changeCall(v, "vault", "setSubVaultStatus", [r.address, !r.now!.active], `Turn ${r.name} ${r.now!.active ? "off" : "on"}`)) }, { text: "Remove", red: true, go: () => add(changeCall(v, "vault", "removeSubVault", [r.address], `Remove ${r.name}`)) }]} /> : <button className="sbtn" onClick={() => setExtra(extra.filter((e) => e.address !== r.address))}>Remove</button>}</td></tr>)}
      </tbody></table></div> : <Empty><b>No destinations yet.</b>Idle {v.asset.symbol} stays in the vault and earns nothing.</Empty>}
      <div className="mact" style={{ paddingTop: 14 }}><button className="btn btn-primary" disabled={!changed.length || !valid} onClick={save}>Add to changes</button>{changed.length > 0 && !valid && <span className="err">{total !== 100 ? `Weights add up to ${total}, not 100` : "Every weight must be a whole number above 0"}</span>}</div>
    </div>
      <div className="card">
        <div className="mhead"><h2>Add a destination</h2></div>
        <div className="tbar"><SearchBox value={find} onChange={setFind} placeholder="Search name or address" label="Search destinations" /></div>
        {offered.length ? <div className="fit"><table className="tb stack la"><thead><tr><th>Vault</th><th title="With rewards. Morpho rates are 7-day averages, Aave's and Euler's are the rates now.">APY</th><th>Deposits</th><th>Can be withdrawn now</th><th></th></tr></thead><tbody>
          {offered.map((m) => <tr key={m.address}><td><span className="asset"><TokenIcon t={m.from} z={24} /><span>{m.name}<br /><Addr a={m.address} /></span></span></td><td data-l="APY">{rate(m.address)}</td><td data-l="Deposits">{fa(BigInt(m.total), v.asset.decimals, v.asset.symbol)}</td><td data-l="Can be withdrawn now">{fa(BigInt(m.withdrawable), v.asset.decimals, v.asset.symbol)}</td><td>{m.closed ? <span className="tag a">{m.closed}</span> : <button className="sbtn" onClick={() => setExtra((x) => [...x, { address: m.address, name: m.name }])}>Add</button>}</td></tr>)}
        </tbody></table></div> : waiting ? <table className="tb stack la"><tbody><LoadingRows cols={5} rows={3} icon={24} two /></tbody></table> : <Empty><b>{failed ? `${failed} did not answer. Reload to try again.` : find ? "No match." : `No more ${v.asset.symbol} destinations on Monad.`}</b></Empty>}
        {failed && offered.length > 0 && <p className="note note-warn" style={{ margin: "12px 16px 0" }}>{failed} did not answer, so its destinations are missing. Reload to try again.</p>}
        <p className="note" style={{ margin: "12px 16px 14px" }}>Adding one moves all routed {v.asset.symbol} out and back in. It fails if a current destination cannot pay out in full.</p>
      </div></div>
  );
}

// ---- fees, caps, pause, ownership ----
type Field = { label: string; unit?: string; init: string; hint?: string; check: (s: string) => boolean };
type Setting = { title: string; fields: Field[]; make: (f: string[]) => Call };
/** Every fee and limit in one list with one button. Only the rows that changed are sent. */
function Limits({ v }: { v: Vault }) {
  const add = useAdd();
  const [f, setF] = useState<Record<string, string>>({});
  const d = v.asset.decimals, s = v.asset.symbol;
  const isA = (x: string) => isAddress(x.trim()) && x.trim() !== zeroAddress, isB = (x: string) => bps(x) !== undefined;
  const fee = (title: string, which: Which, fn: string, now: { bps: number; to: Address }): Setting => ({ title, fields: [{ label: "Fee", unit: "%", init: String(now.bps / 100), check: isB }, { label: "Paid to", init: now.to === zeroAddress ? v.owner : now.to, check: isA }], make: ([p, a]) => changeCall(v, which, fn, [{ feeBps: bps(p), vault: a.trim() }], `${title} ${p}%`) });
  const rows: Setting[] = [
    fee("Performance fee", "vault", "setPerfFee", v.perfFee), fee("Management fee", "vault", "setMgtFee", v.mgtFee), fee("Controller management fee", "controller", "setMgtFee", v.ctrlMgtFee),
    { title: "Early exit fees", fields: [{ label: "Paid to", init: v.earlyExitTo === zeroAddress ? "" : v.earlyExitTo, hint: "Not set", check: isA }], make: ([a]) => changeCall(v, "controller", "setEarlyExitFeeVault", [a.trim()], "Early exit fee receiver") },
    { title: "Deposit cap", fields: [{ label: "Most the vault accepts", unit: s, init: v.depositCap < maxUint256 / BigInt(2) ? formatUnits(v.depositCap, d) : "", hint: "No limit", check: (x) => amount(x, d) !== undefined }], make: ([n]) => changeCall(v, "vault", "setDepositCap", [amount(n, d)], `Deposit cap ${n} ${s}`) },
    { title: "Soft liquidation delay", fields: [{ label: "Delay", unit: "minutes", init: v.softLiqDelay ? String(v.softLiqDelay / 60) : "", hint: "Not set", check: (x) => num(x) > 0 }], make: ([m]) => changeCall(v, "controller", "setSoftLiqDelay", [BigInt(Math.round(num(m) * 60))], `Soft liquidation delay ${m} minutes`) },
  ];
  const id = (r: Setting, i: number) => `${r.title}:${i}`, val = (r: Setting, i: number) => f[id(r, i)] ?? r.fields[i].init;
  const changed = rows.filter((r) => r.fields.some((x, i) => val(r, i).trim() !== x.init)), ok = changed.every((r) => r.fields.every((x, i) => x.check(val(r, i))));
  return (
    <div className="card"><div className="mhead"><h2>Fees and limits</h2></div>
      {rows.map((r) => <div className="setrow" role="group" aria-label={r.title} key={r.title}><h3>{r.title}</h3><div>{r.fields.map((x, i) => <F key={x.label} label={x.label} unit={x.unit} value={val(r, i)} placeholder={x.hint} onChange={(y) => setF({ ...f, [id(r, i)]: y })} bad={changed.includes(r) && !x.check(val(r, i)) && "Not valid"} />)}</div></div>)}
      <div className="mact end"><button className="btn btn-primary" disabled={!changed.length || !ok} onClick={() => { add(changed.map((r) => r.make(r.fields.map((_, i) => val(r, i))))); setF({}); }}>Add to changes</button></div>
    </div>
  );
}
export function Settings({ v }: { v: Vault }) {
  const add = useAdd();
  const pause = (which: Which, on: boolean, name: string, what: string) => <div className="pend"><span>{name} {on && <span className="tag r">Paused</span>}<br /><small className="mute">{what}</small></span><button className={`sbtn ${on ? "" : "r"}`} onClick={() => add({ to: which === "vault" ? v.address : v.controller, data: encodeFunctionData({ abi: abiOf(which), functionName: on ? "unpause" : "pause" }), label: `${on ? "Unpause" : "Pause"} the ${name.toLowerCase()}`, which })}>{on ? "Unpause" : "Pause"}</button></div>;
  return (
    <div className="mgap">
      <Limits v={v} />
      <FeedCard v={v} />
      <div className="card"><div className="mhead"><h2>Pause</h2></div>{pause("vault", v.paused, "Vault", "Stops deposits and withdrawals")}{pause("controller", v.controllerPaused, "Controller", "Stops borrowing, repaying and liquidations")}</div>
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
  const [edit, setEdit] = useState<{ i: number; h: string; w: string }>();
  const admin = Boolean(address && (isAddressEqual(address, v.owner) || me?.isManager));
  const low = LOCKS.filter((l) => l.suggested > (v.delays[`${l.which}:${l.fn}`] ?? 0) && l.suggested <= v.maxDelay);
  const setDelay = (l: (typeof LOCKS)[number], sec: number): Call => {
    const up = sec > (v.delays[`${l.which}:${l.fn}`] ?? 0);
    return changeCall(v, l.which, up ? "increaseTimelock" : "decreaseTimelock", [selectorOf(l.which, l.fn), BigInt(sec)], `${l.label}: ${span(sec)}`);
  };
  const save = (l: (typeof LOCKS)[number]) => {
    const k = `${l.which}:${l.fn}`, h = Math.round(num(edit!.h) * 3600), w = Math.round(num(edit!.w || "0") * 3600), calls: Call[] = [];
    // Window first: raising the delay of the window setting itself would hold it up.
    if (w !== (v.windows[k] ?? 0)) calls.push(changeCall(v, l.which, "setTimelockWindow", [selectorOf(l.which, l.fn), BigInt(w)], `${l.label}: ${w ? `execute within ${span(w)}` : "never expires"}`));
    if (h !== (v.delays[k] ?? 0)) calls.push(setDelay(l, h));
    add(calls); setEdit(undefined);
  };
  const okEdit = (cur: number, win: number) => { const h = Math.round(num(edit!.h) * 3600), w = Math.round(num(edit!.w || "0") * 3600); return h >= 0 && h <= v.maxDelay && w >= 0 && (h !== cur || w !== win); };
  const ready = (p.data?.items ?? []).filter((x) => now >= x.at && !(x.ends > 0 && now > x.ends) && address && isAddressEqual(address, x.by));
  const exec = (x: (typeof ready)[number], own: boolean): Call => ({ to: x.which === "vault" ? v.address : v.controller, data: x.data, label: `Execute: ${describeCall(x.which, x.data, v).title}`, note: own ? undefined : "Must be sent by the address that submitted it", which: x.which });
  return (
    <div className="mgap">
      <div className="card">
        <div className="mhead"><h2>Pending changes</h2>{ready.length > 1 && <button className="btn" onClick={() => add(ready.map((x) => exec(x, true)))}>Execute all {ready.length} ready</button>}</div>
        {p.data?.items.map((x) => {
          const d = describeCall(x.which, x.data, v), to = x.which === "vault" ? v.address : v.controller, ready = now >= x.at, gone = x.ends > 0 && now > x.ends, own = Boolean(address && isAddressEqual(address, x.by));
          return <div className="pend" key={x.which + x.data + x.by}><span><b style={{ fontWeight: 500 }}>{d.title}</b> <span className="mute">{d.detail}</span><br /><small className="mute">Submitted by <Addr a={x.by} />{gone ? <span className="tag r">Expired</span> : ready ? (x.ends ? `Execute within ${span(x.ends - now)}` : "Ready") : `Ready in ${span(x.at - now)}`}</small></span><span className="tl-buttons" style={{ margin: 0 }}><button className="sbtn p" disabled={!ready || gone} title={own ? "" : "Must be sent by the address that submitted it"} onClick={() => add(exec(x, own))}>Execute</button><button className="sbtn r" disabled={!own && !admin} onClick={() => add({ to, data: own ? encodeFunctionData({ abi: vaultAbi, functionName: "revoke", args: [x.data] }) : encodeFunctionData({ abi: vaultAbi, functionName: "revoke", args: [x.data, x.by] }), label: `Revoke: ${d.title}`, which: x.which })}>Revoke</button></span></div>;
        })}
        {!p.data?.items.length && (p.isPending ? <div className="pend"><span className="lines"><Bar w={180} /><Bar w={240} h={12} /></span></div> : <Empty><b>Nothing is waiting.</b></Empty>)}
        {p.data && !p.data.indexed && <p className="note note-warn" style={{ margin: "0 16px 14px" }}>Spine&apos;s indexer did not answer. Only changes submitted from this browser are shown.</p>}
      </div>
      <div className="card">
        <div className="mhead"><div><h2>Delays</h2><p>Raise these last, after setup is finished.</p></div><button className="btn btn-primary" disabled={!low.length} onClick={() => add(low.map((l) => setDelay(l, l.suggested)))}>Use suggested delays</button></div>
        <div className="scroll"><table className="tb stack la"><thead><tr><th>Setting</th><th>Contract</th><th>Delay now</th><th>Time to execute</th><th>Suggested delay</th><th></th></tr></thead><tbody>
          {LOCKS.map((l, i) => { const cur = v.delays[`${l.which}:${l.fn}`] ?? 0, win = v.windows[`${l.which}:${l.fn}`] ?? 0; return <tr key={l.which + l.fn}><td>{l.label}</td><td data-l="Contract">{l.which === "vault" ? "Vault" : "Controller"}</td><td data-l="Delay now">{edit?.i === i ? <input aria-label="Delay in hours" placeholder="hours" value={edit.h} onChange={(e) => setEdit({ ...edit, h: e.target.value })} /> : span(cur)}</td><td data-l="Time to execute">{edit?.i === i ? <input aria-label="Time to execute in hours" placeholder="hours, 0 = no limit" value={edit.w} onChange={(e) => setEdit({ ...edit, w: e.target.value })} /> : win ? span(win) : "No limit"}</td><td data-l="Suggested delay" className="mute">{span(l.suggested)}</td><td>{l.fn === "increaseTimelock" ? null : edit?.i === i ? <><small className="mute">hours </small><button className="sbtn p" disabled={!okEdit(cur, win)} onClick={() => save(l)}>Add</button> <button className="sbtn" onClick={() => setEdit(undefined)}>Cancel</button></> : <button className="sbtn" onClick={() => setEdit({ i, h: String(cur / 3600), w: String(win / 3600) })}>Edit</button>}</td></tr>; })}
        </tbody></table></div>
      </div>
    </div>
  );
}
