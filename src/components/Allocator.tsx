"use client";
import { useMemo, useRef, useState } from "react";
import { zeroAddress, type Hex } from "viem";
import { useAccount } from "wagmi";
import type { MarketRow, VaultSnapshot } from "@/lib/reader";
import { encPA, encVault, makeAction, type Action } from "@/lib/actions";
import { ADDR } from "@/lib/config";
import { capId, collateralIdData, adapterIdData, decodeMarketData, marketData, morphoMarketId } from "@/lib/ids";
import { fmtAmount, fmtPct, perSecondToApr, pctToWad, safeParseUnits, SECONDS_PER_YEAR, wadPct } from "@/lib/format";
import { formatUnits } from "viem";
import { Pair } from "./spine/kit";
import { Badge, Button, Card, Field, Flash, Input, Note, Row, Select, useQueue } from "./ui";

const WAD = BigInt(10) ** BigInt(18);
const ZERO = BigInt(0);
const min = (...xs: bigint[]) => xs.reduce((a, b) => (b < a ? b : a));
const COLORS = ["#7b61ff", "#18a058", "#f0a020", "#2080f0", "#d03050", "#13c2c2", "#8a5cf6", "#e86f3c"];

export const mLabel = (m: MarketRow) => `${m.collateral.symbol}/${m.loan.symbol} ${Number(m.params.lltv) / 1e16}%`;

/** How much more the vault may allocate to a market before one of its three caps (adapter, collateral, market) stops it. */
export function capRoom(snap: VaultSnapshot, m: MarketRow): { room: bigint; limitedBy: string } {
  const blue = snap.adapters.find((a) => a.isBlue)?.address;
  if (!blue) return { room: ZERO, limitedBy: "no adapter" };
  const checks: [string, Hex][] = [
    ["market cap", capId(m.capIdData)],
    [`${m.collateral.symbol} collateral cap`, capId(collateralIdData(m.params.collateralToken))],
    ["adapter cap", capId(adapterIdData(blue))],
  ];
  let best = { room: BigInt(2) ** BigInt(255), limitedBy: "" };
  for (const [name, id] of checks) {
    const c = snap.caps.find((x) => x.id.toLowerCase() === id.toLowerCase());
    if (!c || c.absoluteCap === ZERO) return { room: ZERO, limitedBy: `${name} is 0` };
    let r = c.absoluteCap > c.allocation ? c.absoluteCap - c.allocation : ZERO;
    let by = name;
    if (c.relativeCap < WAD) {
      const relMax = (snap.totalAssets * c.relativeCap) / WAD;
      const rr = relMax > c.allocation ? relMax - c.allocation : ZERO;
      if (rr < r) { r = rr; by = `${name} (${wadPct(c.relativeCap, 0)} of vault)`; }
    }
    if (r < best.room) best = { room: r, limitedBy: by };
  }
  return best;
}
export const withdrawable = (m: MarketRow) => {
  const free = m.totalSupplyAssets > m.totalBorrowAssets ? m.totalSupplyAssets - m.totalBorrowAssets : ZERO;
  return m.vaultSupply < free ? m.vaultSupply : free;
};

export function AllocatorPanel({ snap }: { snap: VaultSnapshot }) {
  const { address } = useAccount();
  const { queue, flash } = useQueue();
  const d = snap.asset.decimals;
  const sym = snap.asset.symbol;
  const v = snap.vault;
  const blue = snap.adapters.find((a) => a.isBlue)?.address;
  const formRef = useRef<HTMLDivElement>(null);

  const liqParams = decodeMarketData(snap.liquidityData);
  const liqId = liqParams ? morphoMarketId(liqParams) : undefined;
  const markets = useMemo(() => [...snap.markets].sort((a, b) => (a.vaultSupply > b.vaultSupply ? -1 : 1)), [snap.markets]);
  const lent = markets.reduce((s, m) => s + m.vaultSupply, ZERO);
  const total = snap.idle + lent;
  const share = (x: bigint) => (total > ZERO ? Number(x) / Number(total) : 0);
  const grossApy = total > ZERO ? markets.reduce((s, m) => s + Number(m.vaultSupply) * m.supplyApy, 0) / Number(total) : 0;
  const isAllocator = !!address && snap.allocators.some((a) => a.toLowerCase() === address.toLowerCase());
  const color = (i: number) => COLORS[i % COLORS.length];

  // ---- move form ----
  const [from, setFrom] = useState<string>("idle");
  const [to, setTo] = useState<string>(markets[0]?.id ?? "idle");
  const [amount, setAmount] = useState("");
  const mById = (id: string) => markets.find((m) => m.id === id);
  const fromM = mById(from);
  const toM = mById(to);
  const available = from === "idle" ? snap.idle : fromM ? withdrawable(fromM) : ZERO;
  const room = to === "idle" ? undefined : toM ? capRoom(snap, toM) : { room: ZERO, limitedBy: "" };
  const maxMove = room ? min(available, room.room) : available;
  const amt = safeParseUnits(amount, d);
  const problems: string[] = [];
  if (from === to) problems.push("Pick two different places.");
  if (amt !== undefined && amt > available) problems.push(`Only ${fmtAmount(available, d)} ${sym} can leave ${from === "idle" ? "idle" : mLabel(fromM!)} right now${fromM ? " (limited by the market's free liquidity)" : ""}.`);
  if (amt !== undefined && room && amt > room.room) problems.push(`Only ${fmtAmount(room.room, d)} ${sym} more fits in ${mLabel(toM!)}: limited by its ${room.limitedBy}. Raise caps in the Curator tab first.`);
  const ok = !!blue && amt !== undefined && amt > ZERO && problems.length === 0;
  const fromName = from === "idle" ? "idle" : fromM ? mLabel(fromM) : "?";
  const toName = to === "idle" ? "idle" : toM ? mLabel(toM) : "?";

  const queueMove = () => {
    if (!ok || !blue) return;
    const acts: Action[] = [];
    if (fromM) acts.push(makeAction(`Deallocate ${amount} ${sym} from ${fromName}`, v, encVault("deallocate", [blue, marketData(fromM.params), amt]), "Allocator or Sentinel"));
    if (toM) acts.push(makeAction(`Allocate ${amount} ${sym} to ${toName}`, v, encVault("allocate", [blue, marketData(toM.params), amt]), "Allocator"));
    queue(...acts);
    setAmount("");
  };
  const prefill = (f: string, t: string) => {
    setFrom(f);
    setTo(t);
    setAmount("");
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  const after = (id: string, cur: bigint) => {
    if (amt === undefined || problems.length) return undefined;
    if (id === from) return cur - amt;
    if (id === to) return cur + amt;
    return undefined;
  };

  // ---- liquidity market / max rate ----
  const [liqSel, setLiqSel] = useState<string>(liqId ?? "none");
  const [maxRate, setMaxRate] = useState(snap.maxRate > ZERO ? String(Math.round(perSecondToApr(snap.maxRate) * 100)) : "200");

  // ---- public allocator ----
  const PA = ADDR.publicAllocator;
  const [paMarket, setPaMarket] = useState<string>(markets[0]?.id ?? "");
  const [paCap, setPaCap] = useState("");
  const paM = mById(paMarket);
  const [paFee, setPaFee] = useState(String(Number(snap.publicAllocator.penalty) / 1e16));

  if (!blue) return <Note tone="warn">Add the Morpho market adapter to the vault first (Deploy &amp; markets, then Curator).</Note>;

  return (
    <div className="vstack">
      {!isAllocator && address && <Note tone="warn">Your wallet isn&apos;t an allocator of this vault. You can still prepare actions here and send them from an allocator wallet or Safe.</Note>}

      <Card title="Where the money is" right={<Flash text={flash} />}>
        <div className="stats">
          <div><small>Total assets</small><b>{fmtAmount(total, d)} {sym}</b></div>
          <div><small>Lent to markets</small><b>{fmtAmount(lent, d)} {sym}</b><small>{fmtPct(share(lent), 1)}</small></div>
          <div><small>Idle in vault</small><b>{fmtAmount(snap.idle, d)} {sym}</b><small>{fmtPct(share(snap.idle), 1)} · earns nothing</small></div>
          <div><small>Est. gross APY</small><b>{fmtPct(grossApy)}</b><small>before {wadPct(snap.performanceFee, 0)} fee</small></div>
        </div>

        <div className="alloc-bar" aria-label="Allocation">
          {markets.map((m, i) => share(m.vaultSupply) > 0 && <i key={m.id} title={`${mLabel(m)}: ${fmtPct(share(m.vaultSupply), 1)}`} style={{ width: `${share(m.vaultSupply) * 100}%`, background: color(i) }} />)}
          {share(snap.idle) > 0 && <i title={`Idle: ${fmtPct(share(snap.idle), 1)}`} style={{ width: `${share(snap.idle) * 100}%` }} className="idle" />}
        </div>

        <table className="table">
          <thead><tr><th>Where</th><th>Vault has</th><th>Room under caps</th><th>Can leave now</th><th>Util.</th><th>APY</th><th></th></tr></thead>
          <tbody>
            {markets.map((m, i) => {
              const r = capRoom(snap, m);
              return (
                <tr key={m.id}>
                  <td>
                    <span className="mkt"><span className="dot" style={{ background: color(i) }} /><Pair a={m.collateral.symbol} b={m.loan.symbol} z={20} /> {mLabel(m)}</span>
                    <div className="muted small">{m.id === liqId ? <Badge tone="ok">Deposits go here</Badge> : `${m.id.slice(0, 10)}…`}</div>
                  </td>
                  <td>{fmtAmount(m.vaultSupply, d)}<div className="muted small">{fmtPct(share(m.vaultSupply), 1)}</div></td>
                  <td title={r.limitedBy ? `Limited by ${r.limitedBy}` : undefined}>{r.room > BigInt(10) ** BigInt(30) ? "no limit" : fmtAmount(r.room, d)}<div className="muted small">{r.limitedBy}</div></td>
                  <td>{fmtAmount(withdrawable(m), d)}</td>
                  <td>{fmtPct(m.utilization, 1)}</td>
                  <td>{fmtPct(m.supplyApy)}</td>
                  <td className="actions">
                    <Button onClick={() => prefill("idle", m.id)} disabled={snap.idle === ZERO || r.room === ZERO}>Add</Button>
                    <Button onClick={() => prefill(m.id, "idle")} disabled={withdrawable(m) === ZERO}>Pull out</Button>
                  </td>
                </tr>
              );
            })}
            <tr>
              <td><span className="mkt"><span className="dot idle" /> Idle</span><div className="muted small">in the vault, not lent</div></td>
              <td>{fmtAmount(snap.idle, d)}<div className="muted small">{fmtPct(share(snap.idle), 1)}</div></td>
              <td className="muted">—</td>
              <td>{fmtAmount(snap.idle, d)}</td>
              <td className="muted">—</td>
              <td>0.00%</td>
              <td />
            </tr>
          </tbody>
        </table>
        <p className="muted small">
          &quot;Room under caps&quot; is how much more can go into a market before its market, collateral or adapter cap stops it. &quot;Can leave now&quot; is what the vault can pull out today: its own supply, limited by what borrowers haven&apos;t borrowed.
          {liqId ? " New deposits go straight to the market marked “Deposits go here”, and withdrawals come from it first." : " No liquidity market is set, so new deposits stay idle until you allocate them."}
        </p>
      </Card>

      <div ref={formRef}>
        <Card title="Move funds">
          <Row>
            <Field label="From">
              <Select value={from} onChange={(x) => { setFrom(x); if (x === to) setTo(x === "idle" ? markets[0]?.id ?? "idle" : "idle"); }}>
                <option value="idle">Idle ({fmtAmount(snap.idle, d)} {sym})</option>
                {markets.map((m) => <option key={m.id} value={m.id}>{mLabel(m)} ({fmtAmount(m.vaultSupply, d)})</option>)}
              </Select>
            </Field>
            <span className="arrow">→</span>
            <Field label="To">
              <Select value={to} onChange={setTo}>
                {markets.map((m) => <option key={m.id} value={m.id} disabled={m.id === from}>{mLabel(m)}</option>)}
                <option value="idle" disabled={from === "idle"}>Idle (keep in vault)</option>
              </Select>
            </Field>
            <Field label={`Amount (${sym})`} grow hint={<>Max {fmtAmount(maxMove, d)} {sym} <button type="button" className="link" onClick={() => setAmount(formatUnits(maxMove, d))}>use max</button></>}>
              <Input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" invalid={amount !== "" && amt === undefined} />
            </Field>
          </Row>

          {amt !== undefined && amt > ZERO && (
            <table className="table compact preview">
              <thead><tr><th></th><th>Now</th><th>After</th></tr></thead>
              <tbody>
                {[["idle", snap.idle] as const, ...markets.map((m) => [m.id, m.vaultSupply] as const)].filter(([id]) => id === from || id === to).map(([id, cur]) => {
                  const a = after(id, cur);
                  return (
                    <tr key={id}>
                      <td>{id === "idle" ? "Idle" : mLabel(mById(id)!)}</td>
                      <td>{fmtAmount(cur, d)} {sym}</td>
                      <td>{a === undefined ? "—" : <b>{fmtAmount(a, d)} {sym}</b>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {problems.map((p) => <Note key={p} tone="danger">{p}</Note>)}
          {ok && (
            <p className="small">
              Queues {fromM && toM ? "two steps: deallocate, then allocate" : fromM ? "one step: deallocate" : "one step: allocate"}.
              {toM && toM.utilization > 0.95 && " The destination market is over 95% utilized, so this will earn well but be hard to pull back."}
            </p>
          )}
          <Row>
            <Button kind="primary" disabled={!ok} onClick={queueMove}>Add to queue</Button>
          </Row>
        </Card>
      </div>

      <div className="grid">
        <Card title="Where new deposits go">
          <p className="small">Now: {liqId && mById(liqId) ? <b>{mLabel(mById(liqId)!)}</b> : <Badge tone="warn">nowhere: deposits stay idle</Badge>}</p>
          <p className="muted small">Deposits are supplied straight into this market, and withdrawals are taken from it first. Pick a liquid market.</p>
          <Row>
            <Field label="Liquidity market" grow>
              <Select value={liqSel} onChange={setLiqSel}>
                <option value="none">None (keep deposits idle)</option>
                {markets.map((m) => <option key={m.id} value={m.id}>{mLabel(m)}</option>)}
              </Select>
            </Field>
            <Button kind="primary" disabled={liqSel === (liqId ?? "none")} onClick={() => {
              const m = mById(liqSel);
              queue(m
                ? makeAction(`Deposits go to ${mLabel(m)}`, v, encVault("setLiquidityAdapterAndData", [blue, marketData(m.params)]), "Allocator")
                : makeAction("Deposits stay idle", v, encVault("setLiquidityAdapterAndData", [zeroAddress, "0x"]), "Allocator"));
            }}>Queue</Button>
          </Row>
        </Card>

        <Card title="Max rate">
          <p className="small">Now: {snap.maxRate === ZERO ? <Badge tone="warn">0: depositors earn nothing</Badge> : <b>{fmtPct(perSecondToApr(snap.maxRate), 0)} APR</b>}</p>
          <p className="muted small">The fastest the share price is allowed to grow. Interest above it stays in the vault and is paid out later. 200% is effectively no limit.</p>
          <Row>
            <Field label="Max rate (% APR, max 200)" grow><Input value={maxRate} onChange={(e) => setMaxRate(e.target.value)} invalid={Number(maxRate) > 200} /></Field>
            <Button kind="primary" disabled={!(Number(maxRate) >= 0 && Number(maxRate) <= 200)} onClick={() => queue(makeAction(`Max rate ${maxRate}% APR`, v, encVault("setMaxRate", [pctToWad(maxRate) / SECONDS_PER_YEAR]), "Allocator"))}>Queue</Button>
          </Row>
        </Card>
      </div>

      <Card title="Public Allocator (borrowers move liquidity themselves)">
        <p className="muted small">
          When a market runs short, a borrower can pull idle cash or another market&apos;s supply into it through the Public Allocator, within the limits below. It needs to be a vault allocator (Curator tab), and the adapter must be active here.
        </p>
        <div className="stats">
          <div><small>Is a vault allocator</small><b>{snap.publicAllocator.isAllocator ? "Yes" : "No"}</b></div>
          <div><small>Adapter active</small><b>{snap.publicAllocator.adapterActive ? "Yes" : "No"}</b></div>
          <div><small>Can pull from idle</small><b>{snap.publicAllocator.canPullFromIdle ? "Yes" : "No"}</b></div>
          <div><small>Fee paid by the borrower</small><b>{wadPct(snap.publicAllocator.penalty)}</b></div>
        </div>
        <table className="table">
          <thead><tr><th>Market</th><th>Max the vault may hold via PA</th><th>Borrowers can pull from it</th></tr></thead>
          <tbody>
            {markets.map((m) => {
              const p = snap.publicAllocator.markets[m.id];
              return (
                <tr key={m.id}>
                  <td>{mLabel(m)}</td>
                  <td>{p && p.cap > ZERO ? `${fmtAmount(p.cap, d)} ${sym}` : <span className="muted">0 (can&apos;t receive)</span>}</td>
                  <td>{p?.canPull ? "Yes" : "No"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Row>
          <Button onClick={() => queue(makeAction(`PA: ${snap.publicAllocator.adapterActive ? "deactivate" : "activate"} adapter`, PA, encPA("setIsActiveAdapter", [v, blue, !snap.publicAllocator.adapterActive]), "Allocator"))}>
            {snap.publicAllocator.adapterActive ? "Deactivate adapter" : "Activate adapter"}
          </Button>
          <Button onClick={() => queue(makeAction(`PA: pull from idle ${!snap.publicAllocator.canPullFromIdle ? "on" : "off"}`, PA, encPA("setCanPullFromIdle", [v, !snap.publicAllocator.canPullFromIdle]), "Allocator"))}>
            {snap.publicAllocator.canPullFromIdle ? "Stop pulls from idle" : "Allow pulls from idle"}
          </Button>
        </Row>
        <hr />
        <Row>
          <Field label="Market">
            <Select value={paMarket} onChange={setPaMarket}>{markets.map((m) => <option key={m.id} value={m.id}>{mLabel(m)}</option>)}</Select>
          </Field>
          <Field label={`Max via PA (${sym})`} grow><Input value={paCap} onChange={(e) => setPaCap(e.target.value)} placeholder={paM ? fmtAmount(snap.publicAllocator.markets[paM.id]?.cap ?? ZERO, d) : ""} /></Field>
          <Button kind="primary" disabled={!paM || safeParseUnits(paCap, d) === undefined} onClick={() => queue(makeAction(`PA: max ${paCap} ${sym} in ${mLabel(paM!)}`, PA, encPA("setAbsoluteCap", [v, blue, paM!.params, safeParseUnits(paCap, d)]), "Allocator"))}>Queue limit</Button>
          <Button disabled={!paM} onClick={() => {
            const cur = snap.publicAllocator.markets[paM!.id]?.canPull ?? false;
            queue(makeAction(`PA: borrowers ${cur ? "can't" : "can"} pull from ${mLabel(paM!)}`, PA, encPA("setCanPullFromMarket", [v, blue, paM!.params, !cur]), "Allocator"));
          }}>{paM && snap.publicAllocator.markets[paM.id]?.canPull ? "Stop pulls from it" : "Allow pulls from it"}</Button>
        </Row>
        <Row>
          <Field label="Fee paid by the borrower (% of amount moved)" grow><Input value={paFee} onChange={(e) => setPaFee(e.target.value)} /></Field>
          <Button onClick={() => queue(makeAction(`PA: fee ${paFee}%`, PA, encPA("setPenalty", [v, pctToWad(paFee)]), "Allocator"))}>Queue fee</Button>
        </Row>
      </Card>
    </div>
  );
}
