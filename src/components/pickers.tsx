"use client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Address, Hex, PublicClient } from "viem";
import { usePublicClient } from "wagmi";
import { adapterIdData, collateralIdData, marketIdData, morphoMarketId, type MarketParams } from "@/lib/ids";
import { readMany, readMarketParams, readTokens, type VaultSnapshot } from "@/lib/reader";
import { ADDR } from "@/lib/config";
import { oracleAbi } from "@/lib/abis/erc20Abi";
import { asAddress } from "@/lib/format";
import { AddressInput, Field, Input, Select } from "./ui";

export type PickedMarket = { params: MarketParams; label: string } | undefined;

/** Pick one of the vault's markets, or any Morpho market by id. */
export function useMarketPicker(snap: VaultSnapshot, title = "Market") {
  const client = usePublicClient() as PublicClient | undefined;
  const [sel, setSel] = useState<string>(snap.markets[0]?.id ?? "custom");
  const [customId, setCustomId] = useState("");
  const custom = useQuery({
    queryKey: ["mp", customId],
    enabled: Boolean(client && /^0x[0-9a-fA-F]{64}$/.test(customId.trim())),
    queryFn: async () => {
      const p = await readMarketParams(client!, customId.trim() as Hex);
      if (!p) return null;
      const t = await readTokens(client!, [p.loanToken, p.collateralToken]);
      return { params: p, label: `${t[p.collateralToken.toLowerCase()]?.symbol ?? "?"}/${t[p.loanToken.toLowerCase()]?.symbol ?? "?"} ${Number(p.lltv) / 1e16}%` };
    },
  });
  const known = snap.markets.find((m) => m.id === sel);
  const picked: PickedMarket = known
    ? { params: known.params, label: `${known.collateral.symbol}/${known.loan.symbol} ${Number(known.params.lltv) / 1e16}%` }
    : custom.data ?? undefined;
  const wrongLoan = picked && picked.params.loanToken.toLowerCase() !== snap.asset.address.toLowerCase();
  // The Morpho market adapter only works with markets on its own rate model (else IrmMismatch),
  // and a market whose oracle reverts can't be borrowed from or liquidated.
  const health = useQuery({
    queryKey: ["market-health", picked?.params.irm, picked?.params.oracle],
    enabled: Boolean(client && picked),
    queryFn: async () => {
      const p = picked!.params;
      const [price] = await readMany(client!, [{ address: p.oracle, abi: oracleAbi, functionName: "price" }]);
      return { irmOk: p.irm.toLowerCase() === ADDR.adaptiveCurveIrm.toLowerCase(), oracleOk: price !== undefined && price > BigInt(0) };
    },
  });
  const unusable = health.data && (!health.data.irmOk || !health.data.oracleOk);

  const ui = (
    <>
      <Field label={title}>
        <Select value={sel} onChange={setSel}>
          {snap.markets.map((m) => (
            <option key={m.id} value={m.id}>
              {m.collateral.symbol}/{m.loan.symbol} {Number(m.params.lltv) / 1e16}% ({m.id.slice(0, 10)}…)
            </option>
          ))}
          <option value="custom">Other market by Morpho market id…</option>
        </Select>
      </Field>
      {sel === "custom" && (
        <Field
          label="Morpho market id"
          hint={custom.isFetching ? "Looking up…" : custom.data === null ? "No market with this id on Morpho" : custom.data ? `Found: ${custom.data.label}` : undefined}
          grow
        >
          <Input value={customId} onChange={(e) => setCustomId(e.target.value)} placeholder="0x… (32 bytes)" spellCheck={false} />
        </Field>
      )}
      {wrongLoan && <span className="danger small">This market&apos;s loan token is not the vault asset.</span>}
      {health.data && !health.data.irmOk && <span className="danger small">This market doesn&apos;t use Morpho&apos;s adaptive rate model, so the vault&apos;s adapter can&apos;t supply to it (IrmMismatch). Create a market with the adaptive IRM instead.</span>}
      {health.data && !health.data.oracleOk && <span className="danger small">This market&apos;s oracle doesn&apos;t return a price, so nobody can borrow from it or be liquidated. Don&apos;t send funds to it.</span>}
    </>
  );
  return { picked: wrongLoan || unusable ? undefined : picked, ui };
}

export type PickedCap = { idData: Hex; label: string } | undefined;

/** Pick a cap id: an existing cap row, an adapter, a collateral token, or a market. */
const CAP_HELP: Record<string, string> = {
  market: "Limits how much the vault can lend into this one market.",
  collateral: "Limits the total across every market that uses this collateral, so one token can't take over the vault.",
  adapter: "Limits the total across all Morpho markets combined. An allocation must fit under all three caps: market, collateral and this one.",
};

export function useCapPicker(snap: VaultSnapshot) {
  const [mode, setMode] = useState<string>(snap.caps[0]?.id ?? "market");
  const [collateral, setCollateral] = useState("");
  const blue = snap.adapters.find((a) => a.isBlue)?.address;
  const market = useMarketPicker(snap, "Market");
  let picked: PickedCap;
  const row = snap.caps.find((c) => c.id === mode);
  if (row) picked = { idData: row.idData, label: row.label };
  else if (mode === "adapter" && blue) picked = { idData: adapterIdData(blue), label: "Adapter" };
  else if (mode === "collateral" && asAddress(collateral)) picked = { idData: collateralIdData(asAddress(collateral)!), label: `Collateral ${collateral.slice(0, 8)}…` };
  else if (mode === "market" && blue && market.picked) picked = { idData: marketIdData(blue, market.picked.params), label: market.picked.label };

  const ui = (
    <>
      <Field label="Cap">
        <Select value={mode} onChange={setMode}>
          {([
            ["market", "One market"],
            ["collateral", "Every market with one collateral"],
            ["adapter", "Everything the vault lends to Morpho (adapter)"],
          ] as const).map(([kind, group]) => (
            <optgroup key={kind} label={group}>
              {snap.caps.filter((c) => c.kind === kind).map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
              {kind === "market" && <option value="market">New market…</option>}
              {kind === "collateral" && <option value="collateral">New collateral…</option>}
              {kind === "adapter" && !snap.caps.some((c) => c.kind === "adapter") && <option value="adapter">Adapter cap</option>}
            </optgroup>
          ))}
        </Select>
        <span className="field-hint">{CAP_HELP[row?.kind ?? mode] ?? ""}</span>
      </Field>
      {mode === "collateral" && (
        <Field label="Collateral token" grow>
          <AddressInput value={collateral} onChange={setCollateral} />
        </Field>
      )}
      {mode === "market" && market.ui}
      {!blue && (mode === "market" || mode === "adapter") && <span className="danger small">Add the Morpho market adapter to the vault first.</span>}
    </>
  );
  return { picked, ui };
}

export function marketKey(p: MarketParams): Hex {
  return morphoMarketId(p);
}
export type { Address };
