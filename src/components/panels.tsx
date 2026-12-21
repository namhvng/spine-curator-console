"use client";
import { useState } from "react";
import type { Address, Hex } from "viem";
import { zeroAddress } from "viem";
import type { VaultSnapshot } from "@/lib/reader";
import {
  adapterRevoke, encAdapter, encPA, encVault, makeAction, VAULT_SELECTORS, ADAPTER_SELECTORS, vaultExecute, vaultRevoke,
} from "@/lib/actions";
import { ADDR } from "@/lib/config";
import { marketData, marketIdData, collateralIdData, morphoMarketId } from "@/lib/ids";
import { asAddress, durationToSeconds, fmtAmount, fmtDuration, pctToWad, safeParseUnits, SECONDS_PER_YEAR, wadPct, isZero } from "@/lib/format";
import { AdapterTimelockedButtons, AddressInput, Badge, Button, Card, Field, Flash, Input, KV, Note, Row, Select, TimelockedButtons, useQueue, Addr } from "./ui";
import { useCapPicker, useMarketPicker } from "./pickers";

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
export function CuratorPanel({ snap }: { snap: VaultSnapshot }) {
  const { queue, flash } = useQueue();
  const v = snap.vault;
  const d = snap.asset.decimals;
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
  const [rel, setRel] = useState("100");
  // fees
  const [perfFee, setPerfFee] = useState("10");
  const [perfRecipient, setPerfRecipient] = useState(isZero(snap.performanceFeeRecipient) ? "" : snap.performanceFeeRecipient);
  const [mgmtFee, setMgmtFee] = useState("0");
  const [mgmtRecipient, setMgmtRecipient] = useState(isZero(snap.managementFeeRecipient) ? "" : snap.managementFeeRecipient);
  // gates
  const [gateKind, setGateKind] = useState("setSendAssetsGate");
  const [gate, setGate] = useState("");
  // timelocks
  const [tlFn, setTlFn] = useState<string>(VAULT_SELECTORS.find((s) => s.name === "increaseAbsoluteCap")!.selector);
  const [tlDays, setTlDays] = useState("3");
  const [tlHours, setTlHours] = useState("0");
  const [abdFn, setAbdFn] = useState<string>(VAULT_SELECTORS.find((s) => s.name === "setAdapterRegistry")!.selector);
  const [abdConfirm, setAbdConfirm] = useState(false);
  // adapter admin
  const [skim, setSkim] = useState("");
  const [burnMarket, setBurnMarket] = useState("");
  const [aTlFn, setATlFn] = useState<string>(ADAPTER_SELECTORS.find((s) => s.name === "burnShares")!.selector);
  const [aTlDays, setATlDays] = useState("3");
  const [aTlHours, setATlHours] = useState("0");

  const absWei = safeParseUnits(abs, d);
  const tlSecs = durationToSeconds(tlDays, tlHours);
  const curTl = snap.timelocks.find((t) => t.selector === tlFn)?.timelock ?? BigInt(0);
  const tlName = VAULT_SELECTORS.find((s) => s.selector === tlFn)?.name ?? tlFn;
  const curCap = cap.picked ? snap.caps.find((c) => c.idData.toLowerCase() === cap.picked!.idData.toLowerCase()) : undefined;
  const blueTimelocks = snap.adapters.find((a) => a.isBlue)?.timelocks ?? [];
  const aCurTl = blueTimelocks.find((t) => t.selector === aTlFn)?.timelock ?? BigInt(0);
  const aTlSecs = durationToSeconds(aTlDays, aTlHours);

  return (
    <div className="grid">
      <Card title="Pending actions" right={<Flash text={flash} />}>
        {snap.pending.length === 0 ? <p className="muted">Nothing pending.</p> : (
          <table className="table">
            <thead><tr><th>Function</th><th>Where</th><th>Executable</th><th></th></tr></thead>
            <tbody>
              {snap.pending.map((p) => (
                <tr key={p.target + p.data}>
                  <td>{p.name}</td>
                  <td className="muted">{p.scope}</td>
                  <td>{p.executableAt <= now ? <Badge tone="ok">now</Badge> : `in ${fmtDuration(p.executableAt - now)}`}</td>
                  <td className="actions">
                    <Button kind="primary" disabled={p.executableAt > now} onClick={() => queue(p.scope === "vault" ? vaultExecute(v, p.name, p.data) : makeAction(`Adapter execute: ${p.name}`, p.target, p.data, "Anyone"))}>Execute</Button>
                    <Button onClick={() => queue(p.scope === "vault" ? vaultRevoke(v, p.name, p.data) : adapterRevoke(p.target, p.name, p.data))}>Revoke</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted small">Anyone can execute a pending action once its timelock has passed. The curator or a sentinel can revoke it before then.</p>
      </Card>

      <Card title="Caps">
        <Row>{cap.ui}</Row>
        {curCap && <p className="muted small">Current: absolute {fmtAmount(curCap.absoluteCap, d)} {snap.asset.symbol}, relative {wadPct(curCap.relativeCap)}, allocated {fmtAmount(curCap.allocation, d)}</p>}
        <Row>
          <Field label={`Absolute cap (${snap.asset.symbol})`} grow><Input value={abs} onChange={(e) => setAbs(e.target.value)} placeholder="e.g. 1500000" /></Field>
        </Row>
        <TimelockedButtons snap={snap} name="increaseAbsoluteCap" label={`Raise absolute cap ${cap.picked?.label} to ${abs}`} inner={cap.picked && absWei !== undefined ? encVault("increaseAbsoluteCap", [cap.picked.idData, absWei]) : undefined} disabled={curCap && absWei !== undefined && absWei < curCap.absoluteCap} />
        <Row>
          <Button kind="danger" disabled={!cap.picked || absWei === undefined} onClick={() => queue(makeAction(`Lower absolute cap ${cap.picked?.label} to ${abs}`, v, encVault("decreaseAbsoluteCap", [cap.picked!.idData, absWei!]), "Curator or Sentinel"))}>Queue lower absolute cap (immediate)</Button>
        </Row>
        <Row>
          <Field label="Relative cap (% of vault)" grow><Input value={rel} onChange={(e) => setRel(e.target.value)} /></Field>
        </Row>
        <TimelockedButtons snap={snap} name="increaseRelativeCap" label={`Raise relative cap ${cap.picked?.label} to ${rel}%`} inner={cap.picked ? encVault("increaseRelativeCap", [cap.picked.idData, pctToWad(rel)]) : undefined} />
        <Row>
          <Button kind="danger" disabled={!cap.picked} onClick={() => queue(makeAction(`Lower relative cap ${cap.picked?.label} to ${rel}%`, v, encVault("decreaseRelativeCap", [cap.picked!.idData, pctToWad(rel)]), "Curator or Sentinel"))}>Queue lower relative cap (immediate)</Button>
        </Row>
        <p className="muted small">Each market has three caps: the adapter, its collateral token, and the market itself. All three must allow an allocation. Relative caps use 100% for &quot;no limit&quot;.</p>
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
        <Row><Field label="Adapter" grow hint="The Morpho market adapter created in Deploy & markets."><AddressInput value={adapter} onChange={setAdapter} /></Field></Row>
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

      <Card title="Timelocks">
        <Row>
          <Field label="Function"><Select value={tlFn} onChange={setTlFn}>{VAULT_SELECTORS.filter((s) => s.name !== "decreaseTimelock").map((s) => <option key={s.selector} value={s.selector}>{s.name}</option>)}</Select></Field>
          <Field label="Days"><Input value={tlDays} onChange={(e) => setTlDays(e.target.value)} /></Field>
          <Field label="Hours"><Input value={tlHours} onChange={(e) => setTlHours(e.target.value)} /></Field>
        </Row>
        <p className="muted small">Current timelock for {tlName}: {fmtDuration(curTl)}. Raising uses increaseTimelock (its own timelock applies). Lowering waits for the current timelock of {tlName}.</p>
        {tlSecs >= curTl ? (
          <TimelockedButtons snap={snap} name="increaseTimelock" label={`Timelock ${tlName} → ${fmtDuration(tlSecs)}`} inner={encVault("increaseTimelock", [tlFn as Hex, tlSecs])} disabled={tlSecs === curTl} />
        ) : (
          <TimelockedButtons snap={snap} name="decreaseTimelock" label={`Timelock ${tlName} → ${fmtDuration(tlSecs)}`} inner={encVault("decreaseTimelock", [tlFn as Hex, tlSecs])} />
        )}
        <hr />
        <Note tone="danger">Abdicating permanently disables a function. Pending submissions for it can never execute.</Note>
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

// ===================== ALLOCATOR =====================
export function AllocatorPanel({ snap }: { snap: VaultSnapshot }) {
  const { queue, flash } = useQueue();
  const v = snap.vault;
  const d = snap.asset.decimals;
  const blue = snap.adapters.find((a) => a.isBlue)?.address;
  const m1 = useMarketPicker(snap, "Market");
  const [amount, setAmount] = useState("");
  const liq = useMarketPicker(snap, "Liquidity market");
  const [maxRate, setMaxRate] = useState("200");
  const paM = useMarketPicker(snap, "Market");
  const [paCap, setPaCap] = useState("");
  const [paPull, setPaPull] = useState("true");
  const [paIdle, setPaIdle] = useState(snap.publicAllocator.canPullFromIdle ? "true" : "false");
  const [paPenalty, setPaPenalty] = useState("0");
  const amt = safeParseUnits(amount, d);
  const PA = ADDR.publicAllocator;

  if (!blue) return <Note tone="warn">Add the Morpho market adapter to the vault first (Deploy & markets, then Curator).</Note>;
  return (
    <div className="grid">
      <Card title="Allocate and deallocate" right={<Flash text={flash} />}>
        <Row>{m1.ui}</Row>
        <Row><Field label={`Amount (${snap.asset.symbol})`} grow hint={`Idle in vault: ${fmtAmount(snap.idle, d)}`}><Input value={amount} onChange={(e) => setAmount(e.target.value)} /></Field></Row>
        <Row>
          <Button kind="primary" disabled={!m1.picked || !amt} onClick={() => queue(makeAction(`Allocate ${amount} to ${m1.picked!.label}`, v, encVault("allocate", [blue, marketData(m1.picked!.params), amt]), "Allocator"))}>Queue allocate</Button>
          <Button disabled={!m1.picked || !amt} onClick={() => queue(makeAction(`Deallocate ${amount} from ${m1.picked!.label}`, v, encVault("deallocate", [blue, marketData(m1.picked!.params), amt]), "Allocator or Sentinel"))}>Queue deallocate</Button>
        </Row>
        <p className="muted small">Allocations must stay within all three caps (adapter, collateral, market). Deallocations are limited by the market&apos;s free liquidity.</p>
      </Card>

      <Card title="Liquidity market and max rate">
        <Row>{liq.ui}</Row>
        <Row>
          <Button kind="primary" disabled={!liq.picked} onClick={() => queue(makeAction(`Liquidity market → ${liq.picked!.label}`, v, encVault("setLiquidityAdapterAndData", [blue, marketData(liq.picked!.params)]), "Allocator"))}>Queue set liquidity market</Button>
          <Button onClick={() => queue(makeAction("Clear liquidity market (deposits stay idle)", v, encVault("setLiquidityAdapterAndData", [zeroAddress, "0x"]), "Allocator"))}>Clear</Button>
        </Row>
        <p className="muted small">Deposits are supplied to this market and withdrawals are taken from it first.</p>
        <hr />
        <Row><Field label="Max rate (% APR, max 200)" grow hint="Caps how fast the share price can rise. Depositors earn nothing while it is 0."><Input value={maxRate} onChange={(e) => setMaxRate(e.target.value)} /></Field></Row>
        <Button kind="primary" disabled={Number(maxRate) > 200} onClick={() => queue(makeAction(`Max rate ${maxRate}% APR`, v, encVault("setMaxRate", [pctToWad(maxRate) / SECONDS_PER_YEAR]), "Allocator"))}>Queue set max rate</Button>
      </Card>

      <Card title="Public Allocator">
        <p className="muted small">Lets borrowers pull vault liquidity into a market, within limits set here by any vault allocator. The Public Allocator must itself be a vault allocator (Curator tab). Status: {snap.publicAllocator.isAllocator ? <Badge tone="ok">allocator</Badge> : <Badge tone="warn">not an allocator</Badge>}</p>
        <Row>
          <Button onClick={() => queue(makeAction("PA: activate Morpho market adapter", PA, encPA("setIsActiveAdapter", [v, blue, true]), "Allocator"))}>Queue activate adapter</Button>
          <Button onClick={() => queue(makeAction("PA: deactivate adapter", PA, encPA("setIsActiveAdapter", [v, blue, false]), "Allocator"))}>Deactivate</Button>
        </Row>
        <Row>{paM.ui}</Row>
        <Row>
          <Field label={`Max allocation via PA (${snap.asset.symbol})`} grow><Input value={paCap} onChange={(e) => setPaCap(e.target.value)} /></Field>
          <Field label="Can pull from this market"><Select value={paPull} onChange={setPaPull}><option value="true">Yes</option><option value="false">No</option></Select></Field>
        </Row>
        <Row>
          <Button kind="primary" disabled={!paM.picked || safeParseUnits(paCap, d) === undefined} onClick={() => queue(makeAction(`PA: max allocation ${paCap} for ${paM.picked!.label}`, PA, encPA("setAbsoluteCap", [v, blue, paM.picked!.params, safeParseUnits(paCap, d)]), "Allocator"))}>Queue PA cap</Button>
          <Button disabled={!paM.picked} onClick={() => queue(makeAction(`PA: can pull from ${paM.picked!.label}: ${paPull}`, PA, encPA("setCanPullFromMarket", [v, blue, paM.picked!.params, paPull === "true"]), "Allocator"))}>Queue pull setting</Button>
        </Row>
        <Row>
          <Field label="Can pull from idle"><Select value={paIdle} onChange={setPaIdle}><option value="true">Yes</option><option value="false">No</option></Select></Field>
          <Button onClick={() => queue(makeAction(`PA: pull from idle ${paIdle}`, PA, encPA("setCanPullFromIdle", [v, paIdle === "true"]), "Allocator"))}>Queue</Button>
          <Field label="Fee paid by caller (% of amount moved)"><Input value={paPenalty} onChange={(e) => setPaPenalty(e.target.value)} /></Field>
          <Button onClick={() => queue(makeAction(`PA: fee ${paPenalty}%`, PA, encPA("setPenalty", [v, pctToWad(paPenalty)]), "Allocator"))}>Queue</Button>
        </Row>
      </Card>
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
