"use client";
import type { VaultSnapshot } from "@/lib/reader";
import { fmtAmount, fmtDuration, fmtPct, isZero, perSecondToApr, wadPct } from "@/lib/format";
import { ADDR } from "@/lib/config";
import { decodeMarketData, morphoMarketId } from "@/lib/ids";
import { Addr, Badge, Card, KV, Note } from "./ui";

export function Dashboard({ snap }: { snap: VaultSnapshot }) {
  const d = snap.asset.decimals;
  const sym = snap.asset.symbol;
  const allocated = snap.adapters.reduce((s, a) => s + a.realAssets, BigInt(0));
  const liqParams = decodeMarketData(snap.liquidityData);
  const liqMarket = liqParams ? snap.markets.find((m) => m.id === morphoMarketId(liqParams)) : undefined;
  const now = BigInt(Math.floor(Date.now() / 1000));
  const weighted = snap.markets.reduce((s, m) => s + Number(m.vaultSupply) * m.supplyApy, 0);
  const grossApy = snap.totalAssets > BigInt(0) ? weighted / Number(snap.totalAssets) : 0;
  const netApy = grossApy * (1 - Number(snap.performanceFee) / 1e18);

  return (
    <div className="grid">
      <Card title="Overview">
        <div className="stats">
          <div className="stat"><span>Total assets</span><b>{fmtAmount(snap.totalAssets, d)} {sym}</b></div>
          <div className="stat"><span>Lent out</span><b>{fmtAmount(allocated, d)} {sym}</b></div>
          <div className="stat"><span>Idle</span><b>{fmtAmount(snap.idle, d)} {sym}</b></div>
          <div className="stat"><span>Est. net APY</span><b>{fmtPct(netApy)}</b></div>
          <div className="stat"><span>Share price</span><b>{fmtAmount(snap.sharePrice, d, 6)}</b></div>
          <div className="stat"><span>Shares</span><b>{fmtAmount(snap.totalSupply, 18)}</b></div>
        </div>
        <KV k="Vault" v={<Addr a={snap.vault} />} />
        <KV k="Asset" v={<><Addr a={snap.asset.address} label={sym} /> ({d} decimals)</>} />
        <KV k="Performance fee" v={<>{wadPct(snap.performanceFee)} → <Addr a={snap.performanceFeeRecipient} /></>} />
        <KV k="Management fee" v={<>{fmtPct(perSecondToApr(snap.managementFee))} / yr → <Addr a={snap.managementFeeRecipient} /></>} />
        <KV k="Max rate" v={snap.maxRate === BigInt(0) ? <Badge tone="warn">0: depositors earn nothing until set</Badge> : `${fmtPct(perSecondToApr(snap.maxRate))} APR`} />
        <KV k="Liquidity market" v={isZero(snap.liquidityAdapter) ? <Badge tone="warn">not set</Badge> : liqMarket ? `${liqMarket.collateral.symbol}/${liqMarket.loan.symbol} ${Number(liqMarket.params.lltv) / 1e16}%` : <Addr a={snap.liquidityAdapter} />} />
      </Card>

      <Card title="Roles">
        <KV k="Owner" v={<Addr a={snap.owner} />} />
        <KV k="Curator" v={isZero(snap.curator) ? <Badge tone="warn">not set</Badge> : <Addr a={snap.curator} />} />
        <KV k="Sentinels" v={snap.sentinels.length ? snap.sentinels.map((a) => <Addr key={a} a={a} />) : <span className="muted">none</span>} />
        <KV k="Allocators" v={snap.allocators.length ? snap.allocators.map((a) => <Addr key={a} a={a} label={a.toLowerCase() === ADDR.publicAllocator.toLowerCase() ? "Public Allocator" : undefined} />) : <span className="muted">none</span>} />
        <KV k="Adapter registry" v={isZero(snap.adapterRegistry) ? <Badge tone="warn">none (any adapter allowed)</Badge> : <Addr a={snap.adapterRegistry} />} />
        <KV k="Gates" v={Object.entries(snap.gates).every(([, g]) => isZero(g)) ? <span className="muted">none (open vault)</span> : Object.entries(snap.gates).filter(([, g]) => !isZero(g)).map(([k, g]) => <span key={k}>{k}: <Addr a={g} /> </span>)} />
        <KV k="Public Allocator" v={snap.publicAllocator.isAllocator ? <>enabled · pull from idle {snap.publicAllocator.canPullFromIdle ? "on" : "off"} · fee {wadPct(snap.publicAllocator.penalty)}</> : <span className="muted">not an allocator</span>} />
      </Card>

      <Card title="Markets">
        {snap.markets.length === 0 ? (
          <p className="muted">No markets connected yet. Add caps for a market in the Curator tab, or create one in Deploy & markets.</p>
        ) : (
          <table className="table">
            <thead>
              <tr><th>Market</th><th>LLTV</th><th>Vault supply</th><th>Market supply</th><th>Util.</th><th>Borrow APY</th><th>Supply APY</th><th>Rate at target</th></tr>
            </thead>
            <tbody>
              {snap.markets.map((m) => (
                <tr key={m.id}>
                  <td><Addr a={m.params.collateralToken} label={m.collateral.symbol} />/{m.loan.symbol}</td>
                  <td>{Number(m.params.lltv) / 1e16}%</td>
                  <td>{fmtAmount(m.vaultSupply, m.loan.decimals)}</td>
                  <td>{fmtAmount(m.totalSupplyAssets, m.loan.decimals)}</td>
                  <td><span className={m.utilization > 0.95 ? "danger" : ""}>{fmtPct(m.utilization, 1)}</span></td>
                  <td>{fmtPct(m.borrowApy)}</td>
                  <td>{fmtPct(m.supplyApy)}</td>
                  <td>{fmtPct(m.rateAtTargetApr)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card title="Caps and allocations">
        {snap.caps.length === 0 ? (
          <p className="muted">No caps set.</p>
        ) : (
          <table className="table">
            <thead><tr><th>Cap</th><th>Type</th><th>Allocated</th><th>Absolute cap</th><th>Used</th><th>Relative cap</th></tr></thead>
            <tbody>
              {snap.caps.map((c) => (
                <tr key={c.id}>
                  <td>{c.label}</td>
                  <td className="muted">{c.kind}</td>
                  <td>{fmtAmount(c.allocation, d)}</td>
                  <td>{fmtAmount(c.absoluteCap, d)}</td>
                  <td>{c.absoluteCap > BigInt(0) ? fmtPct(Number(c.allocation) / Number(c.absoluteCap), 1) : "—"}</td>
                  <td>{wadPct(c.relativeCap)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card title="Pending timelocked actions">
        {snap.logsError && <Note tone="warn">Couldn&apos;t read the vault&apos;s history ({snap.logsError}). Set a start block in Settings to list pending actions, allocators and sentinels.</Note>}
        {snap.pending.length === 0 ? (
          <p className="muted">Nothing pending.</p>
        ) : (
          <table className="table">
            <thead><tr><th>Function</th><th>Where</th><th>Executable</th></tr></thead>
            <tbody>
              {snap.pending.map((p) => (
                <tr key={p.target + p.data}>
                  <td>{p.name}</td>
                  <td className="muted">{p.scope}</td>
                  <td>{p.executableAt <= now ? <Badge tone="ok">now</Badge> : `in ${fmtDuration(p.executableAt - now)}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card title="Timelocks">
        <table className="table compact">
          <thead><tr><th>Function</th><th>Timelock</th><th></th></tr></thead>
          <tbody>
            {snap.timelocks.map((t) => (
              <tr key={t.selector}>
                <td>{t.name}</td>
                <td>{fmtDuration(t.timelock)}</td>
                <td>{t.abdicated && <Badge tone="muted">abdicated</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card title="Adapters">
        {snap.adapters.length === 0 ? (
          <p className="muted">No adapters yet. Create the Morpho market adapter in Deploy & markets, then add it in the Curator tab.</p>
        ) : (
          snap.adapters.map((a) => (
            <div key={a.address} className="adapter">
              <KV k={a.isBlue ? "Morpho market adapter" : "Adapter"} v={<Addr a={a.address} />} />
              <KV k="Assets" v={`${fmtAmount(a.realAssets, d)} ${sym}`} />
              <KV k="Force-deallocate penalty" v={wadPct(a.forceDeallocatePenalty)} />
              {a.isBlue && <KV k="Adapter timelocks" v={a.timelocks.map((t) => `${t.name} ${fmtDuration(t.timelock)}${t.abdicated ? " (abdicated)" : ""}`).join(" · ")} />}
            </div>
          ))
        )}
      </Card>
    </div>
  );
}
