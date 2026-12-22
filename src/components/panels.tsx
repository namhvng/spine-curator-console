"use client";
import { useState } from "react";
import type { Address, Hex } from "viem";
import { zeroAddress } from "viem";
import type { VaultSnapshot } from "@/lib/reader";
import {
  adapterRevoke, encAdapter, encVault, makeAction, VAULT_SELECTORS, ADAPTER_SELECTORS, vaultRevoke,
} from "@/lib/actions";
import { ADDR } from "@/lib/config";
import { marketData, marketIdData, collateralIdData, morphoMarketId } from "@/lib/ids";
import { asAddress, durationToSeconds, fmtAmount, fmtDuration, pctToWad, safeParseUnits, SECONDS_PER_YEAR, wadPct, isZero } from "@/lib/format";
import { AdapterTimelockedButtons, AddressInput, Button, Card, Field, Flash, Input, KV, Note, Row, Select, TimelockedButtons, useQueue, Addr } from "./ui";
import { useCapPicker } from "./pickers";

// ===================== OWNER =====================
export function OwnerPanel({ snap }: { snap: VaultSnapshot }) {
  const { queue, flash } = useQueue();
  const [curator, setCurator] = useState("");
  const [sentinel, setSentinel] = useState("");
  const [name, setName] = useState(snap.name);
  const [symbol, setSymbol] = useState(snap.symbol);
  const [owner, setOwner] = useState("");
  const [confirmOwner, setConfirmOwner] = useState(false);
  const v = snap.vault;
  return (
    <div className="grid">
      <Card title="Curator" right={<Flash text={flash} />}>
        <p className="muted small">Owner only, takes effect immediately. One curator per vault. Current: <Addr a={snap.curator} /></p>
        <Row>
          <Field label="New curator" grow><AddressInput value={curator} onChange={setCurator} /></Field>
          <Button kind="primary" disabled={!asAddress(curator)} onClick={() => queue(makeAction(`Set curator ${curator}`, v, encVault("setCurator", [asAddress(curator)]), "Owner"))}>Queue</Button>
        </Row>
      </Card>
      <Card title="Sentinels">
        <p className="muted small">Sentinels can only reduce risk: revoke pending changes, lower caps and deallocate. Current: {snap.sentinels.length ? snap.sentinels.map((s) => <Addr key={s} a={s} />) : "none"}</p>
        <Row>
          <Field label="Address" grow><AddressInput value={sentinel} onChange={setSentinel} /></Field>
          <Button kind="primary" disabled={!asAddress(sentinel)} onClick={() => queue(makeAction(`Add sentinel ${sentinel}`, v, encVault("setIsSentinel", [asAddress(sentinel), true]), "Owner"))}>Add</Button>
          <Button disabled={!asAddress(sentinel)} onClick={() => queue(makeAction(`Remove sentinel ${sentinel}`, v, encVault("setIsSentinel", [asAddress(sentinel), false]), "Owner"))}>Remove</Button>
        </Row>
      </Card>
      <Card title="Name and symbol">
        <Row>
          <Field label="Name" grow><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Button disabled={!name || name === snap.name} onClick={() => queue(makeAction(`Set name "${name}"`, v, encVault("setName", [name]), "Owner"))}>Queue</Button>
        </Row>
        <Row>
          <Field label="Symbol" grow><Input value={symbol} onChange={(e) => setSymbol(e.target.value)} /></Field>
          <Button disabled={!symbol || symbol === snap.symbol} onClick={() => queue(makeAction(`Set symbol "${symbol}"`, v, encVault("setSymbol", [symbol]), "Owner"))}>Queue</Button>
        </Row>
      </Card>
      <Card title="Transfer ownership" tone="danger">
        <Note tone="danger">Immediate and one-step. If the new address is wrong, control of the vault is lost. Use this to hand the vault from a deployer wallet to DACM&apos;s Owner multisig.</Note>
        <Row>
          <Field label="New owner" grow><AddressInput value={owner} onChange={setOwner} /></Field>
        </Row>
        <label className="check"><input type="checkbox" checked={confirmOwner} onChange={(e) => setConfirmOwner(e.target.checked)} /> I have checked the address, and it is a wallet or Safe that can sign on RISE</label>
        <Button kind="danger" disabled={!asAddress(owner) || !confirmOwner} onClick={() => queue(makeAction(`Transfer ownership to ${owner}`, v, encVault("setOwner", [asAddress(owner)]), "Owner"))}>Queue ownership transfer</Button>
      </Card>
    </div>
  );
}

// ===================== CURATOR =====================
export function CuratorPanel({ snap, goTimelocks }: { snap: VaultSnapshot; goTimelocks?: () => void }) {
  const { queue, flash } = useQueue();
  const now = BigInt(Math.floor(Date.now() / 1000));
  const blue = snap.adapters.find((a) => a.isBlue)?.address;

  // allocators
  const [alloc, setAlloc] = useState("");
  const [allocOn, setAllocOn] = useState("true");
  // adapters
  const [registry, setRegistry] = useState<string>(ADDR.registryList);
  const [adapter, setAdapter] = useState("");
  const [penaltyAdapter, setPenaltyAdapter] = useState(blue ?? "");
  const [penalty, setPenalty] = useState("1");
  // caps
  const cap = useCapPicker(snap);
  const [abs, setAbs] = useState("");
  const [rel, setRel] = useState("");
  // fees
  const [perfFee, setPerfFee] = useState("10");
  const [perfRecipient, setPerfRecipient] = useState(isZero(snap.performanceFeeRecipient) ? "" : snap.performanceFeeRecipient);
  const [mgmtFee, setMgmtFee] = useState("0");
  const [mgmtRecipient, setMgmtRecipient] = useState(isZero(snap.managementFeeRecipient) ? "" : snap.managementFeeRecipient);
  // gates
  const [gateKind, setGateKind] = useState("setSendAssetsGate");
  const [gate, setGate] = useState("");
  // timelocks
  const [abdFn, setAbdFn] = useState<string>(VAULT_SELECTORS.find((s) => s.name === "setAdapterRegistry")!.selector);
  const [abdConfirm, setAbdConfirm] = useState(false);
  // adapter admin
  const [skim, setSkim] = useState("");
  const [burnMarket, setBurnMarket] = useState("");
  const [aTlFn, setATlFn] = useState<string>(ADAPTER_SELECTORS.find((s) => s.name === "burnShares")!.selector);
  const [aTlDays, setATlDays] = useState("3");
  const [aTlHours, setATlHours] = useState("0");

  const curCap = cap.picked ? snap.caps.find((c) => c.idData.toLowerCase() === cap.picked!.idData.toLowerCase()) : undefined;
  const blueTimelocks = snap.adapters.find((a) => a.isBlue)?.timelocks ?? [];
  const aCurTl = blueTimelocks.find((t) => t.selector === aTlFn)?.timelock ?? BigInt(0);
  const aTlSecs = durationToSeconds(aTlDays, aTlHours);

  return (
    <div className="grid">
      <Card title="Timelocked changes" right={<Flash text={flash} />}>
        {snap.pending.length === 0 ? <p className="muted">Nothing submitted and waiting.</p> : (
          <p className="small">{snap.pending.filter((p) => p.executableAt <= now).length} ready to accept, {snap.pending.filter((p) => p.executableAt > now).length} waiting for their timelock.</p>
        )}
        {goTimelocks && <Button onClick={goTimelocks}>Open Timelocks</Button>}
        <p className="muted small">Accept, decline and change timelocks in the Timelocks tab.</p>
      </Card>

      <Card title="Caps" right={<Flash text={flash} />}>
        <Row>{cap.ui}</Row>
        {cap.picked && (
          <>
            <CapEditor
              snap={snap}
              kind="absolute"
              current={curCap?.absoluteCap}
              allocated={curCap?.allocation}
              value={abs}
              onChange={setAbs}
              idData={cap.picked.idData}
              label={cap.picked.label}
              onQueue={queue}
            />
            <CapEditor
              snap={snap}
              kind="relative"
              current={curCap?.relativeCap}
              value={rel}
              onChange={setRel}
              idData={cap.picked.idData}
              label={cap.picked.label}
              onQueue={queue}
            />
          </>
        )}
        <p className="muted small">Raising a cap adds risk, so it goes through the timelock. Lowering one takes effect at once, and a sentinel can do it too. Lowering below what&apos;s already lent stops new lending there but doesn&apos;t pull money out; use Allocator to move it.</p>
      </Card>

      <Card title="Allocators">
        <Row>
          <Field label="Address" grow><AddressInput value={alloc} onChange={setAlloc} /></Field>
          <Field label="Allocator?"><Select value={allocOn} onChange={setAllocOn}><option value="true">Grant</option><option value="false">Remove</option></Select></Field>
        </Row>
        <Row><Button kind="ghost" onClick={() => setAlloc(ADDR.publicAllocator)}>Use Public Allocator address</Button></Row>
        <TimelockedButtons snap={snap} name="setIsAllocator" label={`${allocOn === "true" ? "Grant" : "Remove"} allocator ${alloc}`} inner={asAddress(alloc) ? encVault("setIsAllocator", [asAddress(alloc), allocOn === "true"]) : undefined} />
      </Card>

      <Card title="Adapters and registry">
        <Row><Field label="Adapter registry" grow hint="RISE RegistryList. Set it before adding adapters, then consider abdicating setAdapterRegistry."><AddressInput value={registry} onChange={setRegistry} /></Field></Row>
        <TimelockedButtons snap={snap} name="setAdapterRegistry" label={`Set adapter registry ${registry}`} inner={asAddress(registry) ? encVault("setAdapterRegistry", [asAddress(registry)]) : undefined} />
        <hr />
        <Row><Field label="Adapter" grow hint="The Morpho market adapter created with the vault (or in Markets & setup)."><AddressInput value={adapter} onChange={setAdapter} /></Field></Row>
        <TimelockedButtons snap={snap} name="addAdapter" label={`Add adapter ${adapter}`} inner={asAddress(adapter) ? encVault("addAdapter", [asAddress(adapter)]) : undefined} />
        <TimelockedButtons snap={snap} name="removeAdapter" label={`Remove adapter ${adapter}`} inner={asAddress(adapter) ? encVault("removeAdapter", [asAddress(adapter)]) : undefined} />
        <hr />
        <Row>
          <Field label="Force-deallocate penalty adapter" grow><AddressInput value={penaltyAdapter} onChange={setPenaltyAdapter} /></Field>
          <Field label="Penalty % (max 2)"><Input value={penalty} onChange={(e) => setPenalty(e.target.value)} /></Field>
        </Row>
        <TimelockedButtons snap={snap} name="setForceDeallocatePenalty" label={`Force-deallocate penalty ${penalty}%`} inner={asAddress(penaltyAdapter) ? encVault("setForceDeallocatePenalty", [asAddress(penaltyAdapter), pctToWad(penalty)]) : undefined} disabled={Number(penalty) > 2} />
      </Card>

      <Card title="Fees">
        <p className="muted small">Set the recipient before the fee: the vault rejects a non-zero fee with no recipient.</p>
        <Row><Field label="Performance fee recipient" grow><AddressInput value={perfRecipient} onChange={setPerfRecipient} /></Field></Row>
        <TimelockedButtons snap={snap} name="setPerformanceFeeRecipient" label={`Performance fee recipient ${perfRecipient}`} inner={asAddress(perfRecipient) ? encVault("setPerformanceFeeRecipient", [asAddress(perfRecipient)]) : undefined} />
        <Row><Field label="Performance fee % (max 50)" grow><Input value={perfFee} onChange={(e) => setPerfFee(e.target.value)} /></Field></Row>
        <TimelockedButtons snap={snap} name="setPerformanceFee" label={`Performance fee ${perfFee}%`} inner={encVault("setPerformanceFee", [pctToWad(perfFee)])} disabled={Number(perfFee) > 50} />
        <hr />
        <Row><Field label="Management fee recipient" grow><AddressInput value={mgmtRecipient} onChange={setMgmtRecipient} /></Field></Row>
        <TimelockedButtons snap={snap} name="setManagementFeeRecipient" label={`Management fee recipient ${mgmtRecipient}`} inner={asAddress(mgmtRecipient) ? encVault("setManagementFeeRecipient", [asAddress(mgmtRecipient)]) : undefined} />
        <Row><Field label="Management fee % per year (max 5)" grow><Input value={mgmtFee} onChange={(e) => setMgmtFee(e.target.value)} /></Field></Row>
        <TimelockedButtons snap={snap} name="setManagementFee" label={`Management fee ${mgmtFee}%/yr`} inner={encVault("setManagementFee", [pctToWad(mgmtFee) / SECONDS_PER_YEAR])} disabled={Number(mgmtFee) > 5} />
      </Card>

      <Card title="Gates">
        <Note tone="warn">Receive-shares, send-shares and receive-assets gates can block withdrawals. A gate contract must never revert. Use zero for no gate.</Note>
        <Row>
          <Field label="Gate"><Select value={gateKind} onChange={setGateKind}>
            <option value="setSendAssetsGate">Send assets (who can deposit)</option>
            <option value="setReceiveSharesGate">Receive shares (critical)</option>
            <option value="setSendSharesGate">Send shares (critical)</option>
            <option value="setReceiveAssetsGate">Receive assets (critical)</option>
          </Select></Field>
          <Field label="Gate contract" grow><AddressInput value={gate} onChange={setGate} placeholder="0x… or empty for none" /></Field>
        </Row>
        <TimelockedButtons snap={snap} name={gateKind as "setSendAssetsGate"} label={`${gateKind} ${gate || "none"}`} inner={encVault(gateKind, [asAddress(gate) ?? zeroAddress])} disabled={gate !== "" && !asAddress(gate)} />
      </Card>

      <Card title="Abdicate a function" tone="danger">
        <Note tone="danger">Abdicating permanently disables a function. Pending submissions for it can never execute. Timelock lengths are set in the Timelocks tab.</Note>
        <Row>
          <Field label="Abdicate function" grow><Select value={abdFn} onChange={setAbdFn}>{VAULT_SELECTORS.map((s) => <option key={s.selector} value={s.selector}>{s.name}</option>)}</Select></Field>
        </Row>
        <label className="check"><input type="checkbox" checked={abdConfirm} onChange={(e) => setAbdConfirm(e.target.checked)} /> I understand this can never be undone</label>
        <TimelockedButtons snap={snap} name="abdicate" label={`Abdicate ${VAULT_SELECTORS.find((s) => s.selector === abdFn)?.name}`} inner={encVault("abdicate", [abdFn as Hex])} disabled={!abdConfirm} />
      </Card>

      {blue && (
        <Card title="Morpho market adapter settings">
          <KV k="Adapter" v={<Addr a={blue} />} />
          <Row><Field label="Skim recipient (receives reward tokens sent to the adapter)" grow><AddressInput value={skim} onChange={setSkim} /></Field></Row>
          <AdapterTimelockedButtons snap={snap} adapter={blue} name="setSkimRecipient" label={`Skim recipient ${skim}`} inner={asAddress(skim) ? encAdapter("setSkimRecipient", [asAddress(skim)]) : undefined} />
          <hr />
          <Note tone="danger">burnShares writes off the adapter&apos;s position in a market. Only for a market that has failed. Keep its timelock long.</Note>
          <Row><Field label="Morpho market id" grow><Input value={burnMarket} onChange={(e) => setBurnMarket(e.target.value)} placeholder="0x…" /></Field></Row>
          <AdapterTimelockedButtons snap={snap} adapter={blue} name="burnShares" label={`Burn shares in ${burnMarket.slice(0, 10)}`} inner={/^0x[0-9a-fA-F]{64}$/.test(burnMarket) ? encAdapter("burnShares", [burnMarket as Hex]) : undefined} />
          <hr />
          <Row>
            <Field label="Adapter function"><Select value={aTlFn} onChange={setATlFn}>{ADAPTER_SELECTORS.filter((s) => s.name !== "decreaseTimelock").map((s) => <option key={s.selector} value={s.selector}>{s.name}</option>)}</Select></Field>
            <Field label="Days"><Input value={aTlDays} onChange={(e) => setATlDays(e.target.value)} /></Field>
            <Field label="Hours"><Input value={aTlHours} onChange={(e) => setATlHours(e.target.value)} /></Field>
          </Row>
          <p className="muted small">Current: {fmtDuration(aCurTl)}</p>
          {aTlSecs >= aCurTl ? (
            <AdapterTimelockedButtons snap={snap} adapter={blue} name="increaseTimelock" label={`Adapter timelock → ${fmtDuration(aTlSecs)}`} inner={encAdapter("increaseTimelock", [aTlFn as Hex, aTlSecs])} />
          ) : (
            <AdapterTimelockedButtons snap={snap} adapter={blue} name="decreaseTimelock" label={`Adapter timelock → ${fmtDuration(aTlSecs)}`} inner={encAdapter("decreaseTimelock", [aTlFn as Hex, aTlSecs])} />
          )}
        </Card>
      )}
    </div>
  );
}

// ===================== SENTINEL =====================
export function SentinelPanel({ snap }: { snap: VaultSnapshot }) {
  const { queue, flash } = useQueue();
  const v = snap.vault;
  const d = snap.asset.decimals;
  const blue = snap.adapters.find((a) => a.isBlue)?.address;
  const [confirm, setConfirm] = useState(false);
  const role = "Curator or Sentinel" as const;

  const zeroMarket = (m: VaultSnapshot["markets"][number]) => {
    if (!blue) return [];
    const idData = marketIdData(blue, m.params);
    const label = `${m.collateral.symbol}/${m.loan.symbol} ${Number(m.params.lltv) / 1e16}%`;
    const out = [
      makeAction(`Zero absolute cap ${label}`, v, encVault("decreaseAbsoluteCap", [idData, BigInt(0)]), role),
      makeAction(`Zero relative cap ${label}`, v, encVault("decreaseRelativeCap", [idData, BigInt(0)]), role),
      ...snap.pending.filter((p) => p.scope === "vault" && p.data.toLowerCase().includes(idData.slice(2).toLowerCase())).map((p) => vaultRevoke(v, p.name, p.data)),
    ];
    return out;
  };
  const withdrawable = (m: VaultSnapshot["markets"][number]) => {
    const free = m.totalSupplyAssets - m.totalBorrowAssets;
    return m.vaultSupply < free ? m.vaultSupply : free;
  };
  const deallocateAll = (m: VaultSnapshot["markets"][number]) => {
    const amt = withdrawable(m);
    if (!blue || amt <= BigInt(0)) return undefined;
    return makeAction(`Deallocate ${fmtAmount(amt, d)} from ${m.collateral.symbol}/${m.loan.symbol}`, v, encVault("deallocate", [blue, marketData(m.params), amt]), "Allocator or Sentinel");
  };
  const collaterals = [...new Set(snap.markets.map((m) => m.params.collateralToken))] as Address[];

  return (
    <div className="grid">
      <Card title="Per market" right={<Flash text={flash} />}>
        {snap.markets.length === 0 ? <p className="muted">No markets.</p> : (
          <table className="table">
            <thead><tr><th>Market</th><th>Vault supply</th><th>Withdrawable now</th><th>Util.</th><th></th></tr></thead>
            <tbody>
              {snap.markets.map((m) => (
                <tr key={m.id}>
                  <td>{m.collateral.symbol}/{m.loan.symbol} {Number(m.params.lltv) / 1e16}%</td>
                  <td>{fmtAmount(m.vaultSupply, d)}</td>
                  <td>{fmtAmount(withdrawable(m), d)}</td>
                  <td>{(m.utilization * 100).toFixed(1)}%</td>
                  <td className="actions">
                    <Button kind="danger" onClick={() => queue(...zeroMarket(m))}>Zero caps + revoke</Button>
                    <Button onClick={() => queue(deallocateAll(m))} disabled={withdrawable(m) <= BigInt(0)}>Deallocate</Button>
                    <Button kind="danger" onClick={() => queue(...zeroMarket(m), deallocateAll(m))}>Remove market</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted small">Lowering caps stops new allocations but doesn&apos;t move funds. Deallocating moves what the market has free right now to idle.</p>
      </Card>

      <Card title="Per collateral">
        {collaterals.map((c) => {
          const m = snap.markets.find((x) => x.params.collateralToken === c)!;
          const idData = collateralIdData(c);
          return (
            <Row key={c}>
              <span className="grow">{m.collateral.symbol} <Addr a={c} /></span>
              <Button kind="danger" onClick={() => queue(
                makeAction(`Zero absolute cap collateral ${m.collateral.symbol}`, v, encVault("decreaseAbsoluteCap", [idData, BigInt(0)]), role),
                makeAction(`Zero relative cap collateral ${m.collateral.symbol}`, v, encVault("decreaseRelativeCap", [idData, BigInt(0)]), role),
                ...snap.markets.filter((x) => x.params.collateralToken === c).map(deallocateAll),
              )}>Zero caps + deallocate all {m.collateral.symbol} markets</Button>
            </Row>
          );
        })}
      </Card>

      <Card title="Pending actions">
        {snap.pending.length === 0 ? <p className="muted">Nothing pending.</p> : snap.pending.map((p) => (
          <Row key={p.target + p.data}>
            <span className="grow">{p.name} <span className="muted">({p.scope})</span></span>
            <Button onClick={() => queue(p.scope === "vault" ? vaultRevoke(v, p.name, p.data) : adapterRevoke(p.target, p.name, p.data))}>Revoke</Button>
          </Row>
        ))}
      </Card>

      <Card title="Lockdown" tone="danger">
        <Note tone="danger">Queues: revoke every pending change, zero every cap (adapter, collateral and market), and deallocate everything withdrawable to idle. Depositors can still withdraw.</Note>
        <label className="check"><input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} /> Queue the full lockdown</label>
        <Button kind="danger" disabled={!confirm} onClick={() => {
          const revokes = snap.pending.map((p) => (p.scope === "vault" ? vaultRevoke(v, p.name, p.data) : adapterRevoke(p.target, p.name, p.data)));
          const caps = snap.caps.flatMap((c) => [
            c.absoluteCap > BigInt(0) ? makeAction(`Zero absolute cap ${c.label}`, v, encVault("decreaseAbsoluteCap", [c.idData, BigInt(0)]), role) : undefined,
            c.relativeCap > BigInt(0) ? makeAction(`Zero relative cap ${c.label}`, v, encVault("decreaseRelativeCap", [c.idData, BigInt(0)]), role) : undefined,
          ]);
          queue(...revokes, ...caps, ...snap.markets.map(deallocateAll));
          setConfirm(false);
        }}>Queue lockdown</Button>
      </Card>
      {snap.markets.length > 0 && <p className="muted small">Market ids: {snap.markets.map((m) => `${m.collateral.symbol} ${morphoMarketId(m.params).slice(0, 10)}`).join(" · ")}</p>}
    </div>
  );
}

/** One cap (absolute or relative): shows the current value and turns the new value into a raise (timelocked) or a lower (immediate). */
function CapEditor({ snap, kind, current, allocated, value, onChange, idData, label, onQueue }: {
  snap: VaultSnapshot; kind: "absolute" | "relative"; current?: bigint; allocated?: bigint; value: string; onChange: (v: string) => void;
  idData: Hex; label: string; onQueue: (...a: ReturnType<typeof makeAction>[]) => void;
}) {
  const d = snap.asset.decimals;
  const sym = snap.asset.symbol;
  const abs = kind === "absolute";
  const cur = current ?? BigInt(0);
  const next = abs ? safeParseUnits(value, d) : value.trim() === "" || isNaN(Number(value)) ? undefined : pctToWad(value);
  const show = (x: bigint) => (abs ? `${fmtAmount(x, d)} ${sym}` : wadPct(x));
  const up = next !== undefined && next > cur;
  const down = next !== undefined && next < cur;
  const tooHigh = !abs && next !== undefined && next > BigInt(10) ** BigInt(18);
  const fn = abs ? "AbsoluteCap" : "RelativeCap";
  const text = `${abs ? "Cap" : "Relative cap"} ${label}: ${show(cur)} → ${next !== undefined ? show(next) : ""}`;
  return (
    <div className="cap-edit">
      <div className="cap-now">
        <small>{abs ? "Max amount" : "Max share of the vault"}</small>
        <b>{show(cur)}</b>
        {abs && allocated !== undefined && <small>{fmtAmount(allocated, d)} {sym} lent here now</small>}
        {!abs && <small>{cur >= BigInt(10) ** BigInt(18) ? "100% means no limit" : ""}</small>}
      </div>
      <div className="grow">
        <Field label={abs ? `New max amount (${sym})` : "New max share (%)"} hint={tooHigh ? "Can't be above 100%" : undefined}>
          <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={abs ? fmtAmount(cur, d).replace(/,/g, "") : String(Number(cur) / 1e16)} invalid={value !== "" && (next === undefined || tooHigh)} />
        </Field>
        {up && !tooHigh && <TimelockedButtons snap={snap} name={`increase${fn}` as "increaseAbsoluteCap"} label={text} inner={encVault(`increase${fn}`, [idData, next])} />}
        {down && (
          <div className="tl-buttons">
            <span className="muted small">Lowering applies immediately</span>
            <Button kind="primary" onClick={() => onQueue(makeAction(text, snap.vault, encVault(`decrease${fn}`, [idData, next]), "Curator or Sentinel"))}>Queue lower to {show(next!)}</Button>
          </div>
        )}
        {down && abs && allocated !== undefined && next! < allocated && <p className="small" style={{ color: "var(--amber)" }}>Below the {fmtAmount(allocated, d)} {sym} already lent here: no new lending until it drops under the cap.</p>}
        {next !== undefined && next === cur && <p className="muted small">Same as now.</p>}
      </div>
    </div>
  );
}
