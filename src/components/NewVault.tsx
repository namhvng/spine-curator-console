"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { Address, Hex, PublicClient } from "viem";
import { encodeFunctionData, keccak256, toHex, zeroAddress } from "viem";
import { useAccount, usePublicClient, useWalletClient } from "wagmi";
import { ADDR, DEAD, chain } from "@/lib/config";
import { encErc20, encVault } from "@/lib/actions";
import { vaultV2FactoryAbi } from "@/lib/abis/vaultV2FactoryAbi";
import { adapterFactoryAbi } from "@/lib/abis/adapterFactoryAbi";
import { erc20Abi } from "@/lib/abis/erc20Abi";
import { readMany, readTokens } from "@/lib/reader";
import { asAddress, short } from "@/lib/format";
import { simulateWithRetry } from "@/lib/simulate";
import { txError, type StepState } from "@/lib/useTxFlow";
import { useStore } from "@/lib/store";
import { AddressInput, Button, Field, Input, Note } from "./ui";

/** USDC.e on RISE; override with NEXT_PUBLIC_DEFAULT_ASSET. */
const DEFAULT_ASSET = process.env.NEXT_PUBLIC_DEFAULT_ASSET || "0xe436820ba0C69702c1d3E601d421c0eF38262739";
const DEAD_SHARES = BigInt("1000000000000"); // Morpho's dead-deposit size for a 6-decimal asset

type S = { label: string; state: StepState; info?: string };

/** "New vault" pop-up: creates a Vault V2 and does its first-time setup, one wallet transaction per step. */
export function NewVaultButton({ onCreated }: { onCreated: (v: Address) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>+ New vault</button>
      {open && <NewVaultModal onClose={() => setOpen(false)} onCreated={(v) => { onCreated(v); setOpen(false); }} />}
    </>
  );
}

function NewVaultModal({ onClose, onCreated }: { onClose: () => void; onCreated: (v: Address) => void }) {
  const { address: me, isConnected, chainId } = useAccount();
  const client = usePublicClient() as PublicClient | undefined;
  const { data: wallet } = useWalletClient();
  const qc = useQueryClient();
  const setVault = useStore((s) => s.setVault);
  const [name, setName] = useState("DACM USDC");
  const [symbol, setSymbol] = useState("dacmUSDC");
  const [owner, setOwner] = useState(me ?? "");
  const [asset, setAsset] = useState(DEFAULT_ASSET);
  const [roles, setRoles] = useState(true);
  const [seed, setSeed] = useState(true);
  const [adapter, setAdapter] = useState(true);
  const [steps, setSteps] = useState<S[]>([]);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Address | undefined>();
  useEffect(() => { if (me && !owner) setOwner(me); }, [me, owner]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [busy, onClose]);

  const ownerIsMe = !!me && owner.toLowerCase() === me.toLowerCase();
  const assetInfo = useQuery({
    queryKey: ["nv-asset", asset],
    enabled: Boolean(client && asAddress(asset)),
    queryFn: async () => (await readTokens(client!, [asAddress(asset)!]))[asset.toLowerCase()],
  });
  const bal = useQuery({
    queryKey: ["nv-bal", asset, me],
    enabled: Boolean(client && asAddress(asset) && me),
    queryFn: async () => (await readMany(client!, [{ address: asAddress(asset)!, abi: erc20Abi, functionName: "balanceOf", args: [me] }]))[0] as bigint | undefined,
  });

  const plan = [
    "Create the vault",
    ...(ownerIsMe && (roles || name || symbol) ? [`Name it${roles ? ", make you curator and allocator" : ""}`] : []),
    ...(seed ? ["Approve the starting deposit", "Starting deposit (a tiny amount, kept by 0x…dEaD)"] : []),
    ...(adapter ? ["Create the Morpho market adapter", "Connect the adapter to the vault"] : []),
  ];

  const run = async () => {
    if (!wallet || !client || !me) return;
    setBusy(true);
    const list: S[] = plan.map((label) => ({ label, state: "todo" }));
    setSteps([...list]);
    let i = 0;
    const send = async (to: Address, data: Hex) => {
      list[i] = { ...list[i], state: "now", info: "Simulating" };
      setSteps([...list]);
      await simulateWithRetry(client, me, to, data, i === 0 ? 1 : 6);
      list[i] = { ...list[i], info: "Confirm in wallet" };
      setSteps([...list]);
      const hash = await wallet.sendTransaction({ to, data, chain, account: me });
      list[i] = { ...list[i], info: "Waiting for confirmation" };
      setSteps([...list]);
      const r = await client.waitForTransactionReceipt({ hash });
      if (r.status !== "success") throw new Error("Transaction reverted");
      list[i] = { ...list[i], state: "done", info: undefined };
      setSteps([...list]);
      i += 1;
    };
    try {
      const o = asAddress(owner)!;
      const a = asAddress(asset)!;
      const salt = keccak256(toHex(`${Date.now()}-${Math.random()}`));
      await send(ADDR.vaultV2Factory, encodeFunctionData({ abi: vaultV2FactoryAbi, functionName: "createVaultV2", args: [o, a, salt] }));
      let v: Address | undefined;
      for (let k = 0; k < 10 && (!v || v === zeroAddress); k++) {
        [v] = await readMany(client, [{ address: ADDR.vaultV2Factory, abi: vaultV2FactoryAbi, functionName: "vaultV2", args: [o, a, salt] }]);
        if (!v || v === zeroAddress) await new Promise((r) => setTimeout(r, 1500));
      }
      if (!v || v === zeroAddress) throw new Error("Vault created, but its address couldn't be read yet. Find it under Your vaults.");
      setCreated(v);
      setVault(v);
      if (ownerIsMe && (roles || name || symbol)) {
        const alloc = encVault("setIsAllocator", [me, true]);
        await send(v, encVault("multicall", [[
          ...(name ? [encVault("setName", [name])] : []),
          ...(symbol ? [encVault("setSymbol", [symbol])] : []),
          ...(roles ? [encVault("setCurator", [me]), encVault("submit", [alloc]), alloc] : []),
        ]]));
      }
      if (seed) {
        await send(a, encErc20("approve", [v, BigInt(1000)]));
        await send(v, encVault("mint", [DEAD_SHARES, DEAD]));
      }
      if (adapter) {
        await send(ADDR.marketAdapterFactory, encodeFunctionData({ abi: adapterFactoryAbi, functionName: "createMorphoMarketV1AdapterV2", args: [v] }));
        let ad: Address | undefined;
        for (let k = 0; k < 10 && (!ad || ad === zeroAddress); k++) {
          [ad] = await readMany(client, [{ address: ADDR.marketAdapterFactory, abi: adapterFactoryAbi, functionName: "morphoMarketV1AdapterV2", args: [v] }]);
          if (!ad || ad === zeroAddress) await new Promise((r) => setTimeout(r, 1500));
        }
        const add = encVault("addAdapter", [ad]);
        await send(v, encVault("multicall", [[encVault("submit", [add]), add]]));
      }
      qc.invalidateQueries();
    } catch (e) {
      list[i] = { ...list[i], state: "fail", info: txError(e) };
      setSteps([...list]);
    }
    setBusy(false);
  };

  const done = steps.length > 0 && steps.every((s) => s.state === "done");
  const failed = steps.some((s) => s.state === "fail");
  const seedOk = !seed || (bal.data ?? BigInt(0)) > BigInt(0);
  const canRun = isConnected && chainId === chain.id && !!asAddress(owner) && !!assetInfo.data && assetInfo.data.symbol !== "?" && seedOk && !busy && !done;

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal" role="dialog" aria-label="New vault">
        <header className="card-head">
          <h3>New vault</h3>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose} aria-label="Close">✕</button>
        </header>
        {steps.length === 0 ? (
          <>
            <div className="row">
              <Field label="Name" grow><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
              <Field label="Symbol"><Input value={symbol} onChange={(e) => setSymbol(e.target.value)} /></Field>
            </div>
            <div className="row">
              <Field label="Asset" grow hint={assetInfo.data ? `${assetInfo.data.symbol}, ${assetInfo.data.decimals} decimals. Can never be changed.` : "Can never be changed."}>
                <AddressInput value={asset} onChange={setAsset} />
              </Field>
            </div>
            <div className="row">
              <Field label="Owner" grow hint={ownerIsMe ? "Your connected wallet. Hand ownership to DACM's Safe later in the Owner tab." : "Another address owns it, so naming and roles are left to that owner."}>
                <AddressInput value={owner} onChange={setOwner} />
              </Field>
            </div>
            <label className="check"><input type="checkbox" checked={roles} disabled={!ownerIsMe} onChange={(e) => setRoles(e.target.checked)} /> Make my wallet curator and allocator (for setup; hand them over later)</label>
            <label className="check"><input type="checkbox" checked={seed} onChange={(e) => setSeed(e.target.checked)} /> Starting deposit: a tiny amount of {assetInfo.data?.symbol ?? "the asset"} locked forever, so the share price can&apos;t be manipulated</label>
            <label className="check"><input type="checkbox" checked={adapter} disabled={!ownerIsMe || !roles} onChange={(e) => setAdapter(e.target.checked)} /> Create and connect the Morpho market adapter</label>
            {seed && bal.data === BigInt(0) && <Note tone="warn">Your wallet has no {assetInfo.data?.symbol}. The starting deposit needs a tiny amount (well under 0.01).</Note>}
            {isConnected && chainId !== chain.id && <Note tone="warn">Switch your wallet to RISE first.</Note>}
            {!isConnected && <Note>Connect a wallet first.</Note>}
            <p className="muted small">{plan.length} wallet transaction{plan.length > 1 ? "s" : ""}. Next you add markets and caps in Markets &amp; setup.</p>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <Button kind="ghost" onClick={onClose}>Cancel</Button>
              <Button kind="primary" disabled={!canRun} onClick={run}>Create vault</Button>
            </div>
          </>
        ) : (
          <>
            <ul className="steps">
              {steps.map((s, k) => (
                <li key={k} className={s.state}>
                  <span>{k + 1}. {s.label}</span>
                  <span>{s.state === "done" ? "✓" : s.state === "fail" ? "✕" : s.state === "now" ? s.info : ""}</span>
                </li>
              ))}
            </ul>
            {failed && <div className="danger small">{steps.find((s) => s.state === "fail")?.info}</div>}
            {created && <p className="small">Vault <code>{short(created)}</code> {done ? "is ready." : "was created."}</p>}
            <div className="row" style={{ justifyContent: "flex-end" }}>
              {failed && !busy && <Button onClick={() => setSteps([])}>Back</Button>}
              {created && !busy && <Button kind="primary" onClick={() => onCreated(created)}>Open the vault</Button>}
              {!created && !busy && failed && <Button kind="ghost" onClick={onClose}>Close</Button>}
            </div>
            {failed && created && <p className="muted small">The vault exists. Finish the remaining steps in Markets &amp; setup.</p>}
          </>
        )}
      </div>
    </div>
  );
}
