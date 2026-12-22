"use client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Address, Hex, PublicClient } from "viem";
import { encodeFunctionData, keccak256, toHex, zeroAddress } from "viem";
import { useAccount, usePublicClient } from "wagmi";
import { ADDR, DEAD, LLTV_OPTIONS } from "@/lib/config";
import { encErc20, encMorpho, encVault, makeAction, VAULT_SELECTORS } from "@/lib/actions";
import { vaultV2FactoryAbi } from "@/lib/abis/vaultV2FactoryAbi";
import { adapterFactoryAbi } from "@/lib/abis/adapterFactoryAbi";
import { morphoAbi } from "@/lib/abis/morphoAbi";
import { oracleAbi } from "@/lib/abis/erc20Abi";
import { adapterIdData, collateralIdData, marketIdData, morphoMarketId, type MarketParams } from "@/lib/ids";
import { readMany, readTokens, type VaultSnapshot } from "@/lib/reader";
import { asAddress, fmtAmount, pctToWad, safeParseUnits, isZero, short } from "@/lib/format";
import { useStore } from "@/lib/store";
import { AddressInput, Addr, Badge, Button, Card, Field, Flash, Input, KV, Note, Row, Select, useQueue } from "./ui";

export function DeployPanel({ snap }: { snap?: VaultSnapshot }) {
  const client = usePublicClient() as PublicClient | undefined;
  const { address: me } = useAccount();
  const setVault = useStore((s) => s.setVault);
  const { queue, flash } = useQueue();

  // ---- vault ----
  const [owner, setOwner] = useState("");
  const [asset, setAsset] = useState("");
  const [salt, setSalt] = useState(() => keccak256(toHex(`${Date.now()}-${Math.random()}`)));
  const [lookup, setLookup] = useState<string>("");
  const assetInfo = useQuery({
    queryKey: ["tok", asset],
    enabled: Boolean(client && asAddress(asset)),
    queryFn: async () => (await readTokens(client!, [asAddress(asset)!]))[asset.trim().toLowerCase()],
  });

  // ---- adapter ----
  const vault = snap?.vault;
  const existingAdapter = useQuery({
    queryKey: ["adapterOf", vault],
    enabled: Boolean(client && vault),
    queryFn: async () => (await readMany(client!, [{ address: ADDR.marketAdapterFactory, abi: adapterFactoryAbi, functionName: "morphoMarketV1AdapterV2", args: [vault] }]))[0] as Address | undefined,
  });

  // ---- dead deposit ----
  const [deadShares, setDeadShares] = useState("1000000000000");

  // ---- market ----
  const [loan, setLoan] = useState("");
  const [coll, setColl] = useState("");
  const [oracle, setOracle] = useState("");
  const [irm, setIrm] = useState<string>(ADDR.adaptiveCurveIrm);
  const [lltv, setLltv] = useState("77");
  const loanToken = asAddress(loan) ?? snap?.asset.address;
  const mp: MarketParams | undefined =
    loanToken && asAddress(coll) && asAddress(oracle) && asAddress(irm)
      ? { loanToken, collateralToken: asAddress(coll)!, oracle: asAddress(oracle)!, irm: asAddress(irm)!, lltv: pctToWad(lltv) }
      : undefined;
  const marketCheck = useQuery({
    queryKey: ["mkt", mp && morphoMarketId(mp), mp?.oracle],
    enabled: Boolean(client && mp),
    queryFn: async () => {
      const id = morphoMarketId(mp!);
      const [exists, lltvOk, irmOk, price] = await readMany(client!, [
        { address: ADDR.morpho, abi: morphoAbi, functionName: "idToMarketParams", args: [id] },
        { address: ADDR.morpho, abi: morphoAbi, functionName: "isLltvEnabled", args: [mp!.lltv] },
        { address: ADDR.morpho, abi: morphoAbi, functionName: "isIrmEnabled", args: [mp!.irm] },
        { address: mp!.oracle, abi: oracleAbi, functionName: "price" },
      ]);
      const toks = await readTokens(client!, [mp!.loanToken, mp!.collateralToken]);
      const lt = toks[mp!.loanToken.toLowerCase()];
      const ct = toks[mp!.collateralToken.toLowerCase()];
      // price is loan units per collateral unit, scaled by 1e36
      const human = price !== undefined && lt && ct ? (Number(price) / 1e36) * 10 ** (ct.decimals - lt.decimals) : undefined;
      return { id, exists: exists && exists[0] !== zeroAddress, lltvOk: Boolean(lltvOk), irmOk: Boolean(irmOk), price: price as bigint | undefined, human, lt, ct };
    },
  });
  const [seed, setSeed] = useState("1");
  const [initAbs, setInitAbs] = useState("");
  const blue = snap?.adapters.find((a) => a.isBlue)?.address ?? existingAdapter.data;

  const zeroTimelocks = snap ? ["increaseAbsoluteCap", "increaseRelativeCap"].every((n) => snap.timelocks.find((t) => t.name === n)?.timelock === BigInt(0)) : false;

  return (
    <div className="grid">
      <Card title="1. Create the vault" right={<Flash text={flash} />}>
        <p className="muted small">VaultV2Factory <Addr a={ADDR.vaultV2Factory} />. The owner can be your deployer wallet for setup; hand it to DACM&apos;s Owner multisig in the Owner tab when done.</p>
        <Row>
          <Field label="Owner" grow><AddressInput value={owner} onChange={setOwner} /></Field>
          {me && <Button kind="ghost" onClick={() => setOwner(me)}>Use my wallet</Button>}
        </Row>
        <Row>
          <Field label="Asset (USDC on RISE)" grow hint={assetInfo.data ? `${assetInfo.data.symbol}, ${assetInfo.data.decimals} decimals` : "The vault asset can never be changed. Confirm the canonical USDC address."}>
            <AddressInput value={asset} onChange={setAsset} />
          </Field>
        </Row>
        <Row><Field label="Salt" grow><Input value={salt} onChange={(e) => setSalt(e.target.value as Hex)} spellCheck={false} /></Field></Row>
        <Button kind="primary" disabled={!asAddress(owner) || !asAddress(asset) || !/^0x[0-9a-fA-F]{64}$/.test(salt)} onClick={() => {
          queue(makeAction(`Create vault (owner ${owner.slice(0, 8)}…, asset ${assetInfo.data?.symbol ?? asset.slice(0, 8)})`, ADDR.vaultV2Factory, encodeFunctionData({ abi: vaultV2FactoryAbi, functionName: "createVaultV2", args: [asAddress(owner)!, asAddress(asset)!, salt as Hex] }), "Anyone"));
        }}>Queue create vault</Button>
        <Row>
          <Button kind="ghost" disabled={!client || !asAddress(owner) || !asAddress(asset)} onClick={async () => {
            const [addr] = await readMany(client!, [{ address: ADDR.vaultV2Factory, abi: vaultV2FactoryAbi, functionName: "vaultV2", args: [asAddress(owner), asAddress(asset), salt] }]);
            if (addr && !isZero(addr)) { setLookup(addr); setVault(addr); } else setLookup("not created yet");
          }}>After it&apos;s mined: find and open the vault</Button>
          {lookup && <span className="small">{lookup.startsWith("0x") ? <>Opened <Addr a={lookup} /></> : lookup}</span>}
        </Row>
      </Card>

      <Card title="2. Roles">
        {!snap ? <p className="muted">Open a vault first.</p> : (() => {
          const meL = me?.toLowerCase();
          const isOwner = !!meL && snap.owner?.toLowerCase() === meL;
          const isCurator = !!meL && snap.curator?.toLowerCase() === meL;
          const isAlloc = !!meL && snap.allocators.some((a) => a.toLowerCase() === meL);
          const allocTl = snap.timelocks.find((t) => t.name === "setIsAllocator")?.timelock ?? BigInt(0);
          return (
            <>
              <p className="muted small">A new vault has an owner but no curator or allocator, so curator steps (adapters, caps, fees) fail as Unauthorized until these are set. During setup the deployer wallet can hold both; hand them to DACM&apos;s wallets or Safes later (Owner tab).</p>
              <KV k="Owner" v={<Addr a={snap.owner} />} />
              <KV k="Curator" v={isZero(snap.curator) ? <Badge tone="warn">not set</Badge> : <Addr a={snap.curator} />} />
              <KV k="Allocators" v={snap.allocators.length ? snap.allocators.map((a) => <Addr key={a} a={a} />) : <Badge tone="warn">none</Badge>} />
              {me && isOwner && (!isCurator || !isAlloc) && (
                <Button kind="primary" disabled={!isCurator && !isOwner} onClick={() => {
                  const inner = encVault("setIsAllocator", [me, true]);
                  queue(
                    ...(isCurator ? [] : [makeAction(`Set curator ${short(me)}`, snap.vault, encVault("setCurator", [me]), "Owner")]),
                    ...(isAlloc ? [] : [
                      makeAction(`Submit: allocator ${short(me)}`, snap.vault, encVault("submit", [inner]), "Curator"),
                      ...(allocTl === BigInt(0) ? [makeAction(`Execute: allocator ${short(me)}`, snap.vault, inner, "Anyone")] : []),
                    ]),
                  );
                }}>Queue: make {short(me)} {!isCurator && !isAlloc ? "curator and allocator" : !isCurator ? "curator" : "allocator"}</Button>
              )}
              {me && !isOwner && (!isCurator || !isAlloc) && <Note>Only the owner ({short(snap.owner)}) can set the curator.</Note>}
              {isCurator && isAlloc && <Badge tone="ok">Your wallet is curator and allocator</Badge>}
            </>
          );
        })()}
      </Card>

      <Card title="3. Dead deposit">
        {!snap ? <p className="muted">Open a vault first.</p> : (
          <>
            <p className="muted small">The vault&apos;s first transaction: mint shares to 0x…dEaD so the share price can&apos;t be manipulated. Use the share amount from Morpho&apos;s Vault V2 dead-deposit guide for a {snap.asset.decimals}-decimal asset.</p>
            {snap.totalSupply > BigInt(0) && <Note tone="info">This vault already has {fmtAmount(snap.totalSupply, 18, 6)} shares.</Note>}
            <Row><Field label="Shares to mint (raw units)" grow><Input value={deadShares} onChange={(e) => setDeadShares(e.target.value)} /></Field></Row>
            <Button kind="primary" disabled={!/^\d+$/.test(deadShares)} onClick={() => queue(
              makeAction(`Approve ${snap.asset.symbol} for vault`, snap.asset.address, encErc20("approve", [snap.vault, BigInt(2) ** BigInt(256) - BigInt(1)]), "Token holder"),
              makeAction(`Dead deposit: mint ${deadShares} shares to 0x…dEaD`, snap.vault, encVault("mint", [BigInt(deadShares), DEAD]), "Token holder"),
            )}>Queue approve + dead deposit</Button>
          </>
        )}
      </Card>

      <Card title="4. Morpho market adapter">
        {!snap ? <p className="muted">Open a vault first.</p> : (
          <>
            <p className="muted small">One adapter per vault connects it to Morpho Blue markets. Factory <Addr a={ADDR.marketAdapterFactory} />.</p>
            {existingAdapter.data && !isZero(existingAdapter.data) ? (
              <KV k="Adapter for this vault" v={<><Addr a={existingAdapter.data} /> {snap.adapters.some((a) => a.address.toLowerCase() === existingAdapter.data!.toLowerCase()) ? <Badge tone="ok">added to vault</Badge> : <Badge tone="warn">not added yet: Curator → Adapters</Badge>}</>} />
            ) : (
              <Button kind="primary" onClick={() => queue(makeAction("Create Morpho market adapter", ADDR.marketAdapterFactory, encodeFunctionData({ abi: adapterFactoryAbi, functionName: "createMorphoMarketV1AdapterV2", args: [snap.vault] }), "Anyone"))}>Queue create adapter</Button>
            )}
            <p className="muted small">Then in the Curator tab: set the adapter registry to RegistryList, add the adapter, and raise its burnShares timelock before funds arrive.</p>
          </>
        )}
      </Card>

      <Card title="5. Create a market">
        <p className="muted small">Morpho <Addr a={ADDR.morpho} />. Market parameters are permanent.</p>
        <Row><Field label="Loan token" grow hint={snap ? `Defaults to the vault asset (${snap.asset.symbol})` : undefined}><AddressInput value={loan} onChange={setLoan} placeholder={snap?.asset.address ?? "0x…"} /></Field></Row>
        <Row><Field label="Collateral token" grow><AddressInput value={coll} onChange={setColl} /></Field></Row>
        <Row><Field label="Oracle (from RISEx)" grow><AddressInput value={oracle} onChange={setOracle} /></Field></Row>
        <Row>
          <Field label="IRM" grow><AddressInput value={irm} onChange={setIrm} /></Field>
          <Field label="LLTV"><Select value={lltv} onChange={setLltv}>{LLTV_OPTIONS.map((o) => <option key={o} value={o}>{o}%</option>)}</Select></Field>
        </Row>
        {marketCheck.data && (
          <div className="checks">
            <KV k="Market id" v={<code>{marketCheck.data.id}</code>} />
            <KV k="Oracle price" v={marketCheck.data.human !== undefined ? <>1 {marketCheck.data.ct?.symbol} = {marketCheck.data.human.toLocaleString("en-US", { maximumSignificantDigits: 8 })} {marketCheck.data.lt?.symbol}</> : <Badge tone="danger">price() failed</Badge>} />
            <KV k="LLTV enabled" v={marketCheck.data.lltvOk ? <Badge tone="ok">yes</Badge> : <Badge tone="danger">no</Badge>} />
            <KV k="IRM enabled" v={marketCheck.data.irmOk ? <Badge tone="ok">yes</Badge> : <Badge tone="danger">no</Badge>} />
            <KV k="Status" v={marketCheck.data.exists ? <Badge tone="ok">market exists</Badge> : <Badge tone="muted">not created</Badge>} />
          </div>
        )}
        <Note tone="warn">Check the oracle price above against an independent source before creating. It can never be changed.</Note>
        <Row>
          <Button kind="primary" disabled={!mp || !marketCheck.data || marketCheck.data.exists || !marketCheck.data.lltvOk || !marketCheck.data.irmOk} onClick={() => queue(makeAction(`Create market ${marketCheck.data?.ct?.symbol}/${marketCheck.data?.lt?.symbol} ${lltv}%`, ADDR.morpho, encMorpho("createMarket", [mp]), "Anyone"))}>Queue create market</Button>
        </Row>
        <hr />
        <Row>
          <Field label={`Seed supply to 0x…dEaD (${marketCheck.data?.lt?.symbol ?? "loan token"})`} grow hint="Small permanent supply so the market is never empty."><Input value={seed} onChange={(e) => setSeed(e.target.value)} /></Field>
          <Button disabled={!mp || !marketCheck.data?.lt || safeParseUnits(seed, marketCheck.data.lt.decimals) === undefined} onClick={() => queue(
            makeAction(`Approve ${marketCheck.data!.lt.symbol} for Morpho`, mp!.loanToken, encErc20("approve", [ADDR.morpho, safeParseUnits(seed, marketCheck.data!.lt.decimals)]), "Token holder"),
            makeAction(`Supply ${seed} ${marketCheck.data!.lt.symbol} to market on behalf of 0x…dEaD`, ADDR.morpho, encMorpho("supply", [mp, safeParseUnits(seed, marketCheck.data!.lt.decimals), BigInt(0), DEAD, "0x"]), "Token holder"),
          )}>Queue market dead deposit</Button>
        </Row>
      </Card>

      <Card title="6. Connect the market to the vault">
        {!snap || !blue || isZero(blue) ? <p className="muted">Open a vault with its Morpho market adapter first.</p> : !mp ? <p className="muted">Fill in the market above.</p> : (
          <>
            <p className="muted small">Raises the three caps for this market: adapter, collateral and market. Relative caps go to 100%.</p>
            <Row><Field label={`Absolute cap (${snap.asset.symbol})`} grow><Input value={initAbs} onChange={(e) => setInitAbs(e.target.value)} /></Field></Row>
            <Button kind="primary" disabled={safeParseUnits(initAbs, snap.asset.decimals) === undefined} onClick={() => {
              const amt = safeParseUnits(initAbs, snap.asset.decimals)!;
              const list = [adapterIdData(blue), collateralIdData(mp.collateralToken), marketIdData(blue, mp)];
              const acts = list.flatMap((idData, i) => {
                const name = ["adapter", "collateral", "market"][i];
                const absInner = encVault("increaseAbsoluteCap", [idData, amt]);
                const relInner = encVault("increaseRelativeCap", [idData, pctToWad("100")]);
                return [
                  makeAction(`Submit: ${name} absolute cap ${initAbs}`, snap.vault, encVault("submit", [absInner]), "Curator"),
                  ...(zeroTimelocks ? [makeAction(`Execute: ${name} absolute cap`, snap.vault, absInner, "Anyone")] : []),
                  makeAction(`Submit: ${name} relative cap 100%`, snap.vault, encVault("submit", [relInner]), "Curator"),
                  ...(zeroTimelocks ? [makeAction(`Execute: ${name} relative cap`, snap.vault, relInner, "Anyone")] : []),
                ];
              });
              queue(...acts);
            }}>Queue caps{zeroTimelocks ? " (submit + execute)" : " (submit; execute after the timelock)"}</Button>
            <p className="muted small">If the adapter or collateral cap is already higher, skip that row in the queue: increases below the current cap revert.</p>
          </>
        )}
      </Card>

      <Card title="Reference: RISE addresses">
        {Object.entries(ADDR).map(([k, a]) => <KV key={k} k={k} v={<Addr a={a} />} />)}
        <p className="muted small">Vault functions with a curator timelock: {VAULT_SELECTORS.length}.</p>
      </Card>
    </div>
  );
}
