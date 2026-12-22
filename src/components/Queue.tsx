"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import type { Address, Hex, PublicClient } from "viem";
import { BaseError, ContractFunctionRevertedError, decodeErrorResult, encodeFunctionData } from "viem";
import { useAccount, usePublicClient, useSwitchChain, useWalletClient } from "wagmi";
import { simulateWithRetry } from "@/lib/simulate";
import { chain } from "@/lib/config";
import { describeCall, encVault, type Action } from "@/lib/actions";
import { vaultV2Abi } from "@/lib/abis/vaultV2Abi";
import { adapterAbi } from "@/lib/abis/adapterAbi";
import { morphoAbi } from "@/lib/abis/morphoAbi";
import { publicAllocatorAbi } from "@/lib/abis/publicAllocatorAbi";
import { safeAbi } from "@/lib/abis/safeAbi";
import { readMany } from "@/lib/reader";
import { approvedBySender, buildSafeTx, combineSignatures, decodePackage, encodePackage, safeTxHash, safeTypedData, txBuilderJson, type SafePackage } from "@/lib/safe";
import { asAddress, explorerTx, short } from "@/lib/format";
import { useStore } from "@/lib/store";
import { Addr, AddressInput, Badge, Button, Field, Input, Note, Row } from "./ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
function errorText(e: any): string {
  if (e instanceof BaseError) {
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (revert?.data?.errorName) return `Reverted: ${revert.data.errorName}`;
    const raw = (e.walk((x: any) => typeof x?.data === "string" && x.data.startsWith("0x")) as any)?.data as Hex | undefined;
    if (raw && raw.length >= 10) {
      for (const abi of [vaultV2Abi, adapterAbi, morphoAbi, publicAllocatorAbi, safeAbi]) {
        try {
          return `Reverted: ${decodeErrorResult({ abi, data: raw }).errorName}`;
        } catch {
          /* next */
        }
      }
    }
    return e.shortMessage;
  }
  return e?.message ?? String(e);
}

type Status = Record<string, { state: "sending" | "done" | "failed"; info?: string; hash?: string }>;

export function QueuePanel({ vault }: { vault?: Address }) {
  const queue = useStore((s) => s.queue);
  const remove = useStore((s) => s.remove);
  const move = useStore((s) => s.move);
  const clear = useStore((s) => s.clear);
  const [mode, setMode] = useState<"wallet" | "safe" | "export">("wallet");

  return (
    <aside className="queue">
      <header className="queue-head">
        <h3>Transaction queue <Badge>{queue.length}</Badge></h3>
        {queue.length > 0 && <Button kind="ghost" onClick={clear}>Clear</Button>}
      </header>
      {queue.length === 0 ? (
        <p className="muted small">Actions you queue from any tab collect here. Review them, then send from your wallet, sign them as a Safe batch, or export them.</p>
      ) : (
        <ol className="queue-list">
          {queue.map((a, i) => (
            <li key={a.id}>
              <div className="q-top">
                <span className="q-label">{a.label}</span>
                <span className="q-btns">
                  <button onClick={() => move(a.id, -1)} disabled={i === 0} title="Move up">↑</button>
                  <button onClick={() => move(a.id, 1)} disabled={i === queue.length - 1} title="Move down">↓</button>
                  <button onClick={() => remove(a.id)} title="Remove">✕</button>
                </span>
              </div>
              <div className="q-meta">
                {a.role && <Badge tone="muted">{a.role}</Badge>} → <Addr a={a.to} />
              </div>
              <code className="q-call">{describeCall(a.data)}</code>
            </li>
          ))}
        </ol>
      )}
      {queue.length > 0 && (
        <>
          <div className="seg">
            {(["wallet", "safe", "export"] as const).map((m) => (
              <button key={m} className={mode === m ? "on" : ""} onClick={() => setMode(m)}>
                {m === "wallet" ? "Wallet" : m === "safe" ? "Safe multisig" : "Export"}
              </button>
            ))}
          </div>
          {mode === "wallet" && <WalletExec actions={queue} vault={vault} />}
          {mode === "safe" && <SafeExec actions={queue} />}
          {mode === "export" && <ExportExec actions={queue} />}
        </>
      )}
    </aside>
  );
}

function WalletExec({ actions, vault }: { actions: Action[]; vault?: Address }) {
  const { address, chainId, isConnected } = useAccount();
  const { switchChain } = useSwitchChain();
  const { data: wallet } = useWalletClient();
  const client = usePublicClient() as PublicClient | undefined;
  const qc = useQueryClient();
  const remove = useStore((s) => s.remove);
  const [status, setStatus] = useState<Status>({});
  const [busy, setBusy] = useState(false);
  const allVault = vault && actions.length > 1 && actions.every((a) => a.to.toLowerCase() === vault.toLowerCase() && !a.value);
  const [batch, setBatch] = useState(true);

  if (!isConnected) return <Note>Connect a wallet to send these directly.</Note>;
  if (chainId !== chain.id) return <Button kind="primary" onClick={() => switchChain({ chainId: chain.id })}>Switch wallet to RISE</Button>;

  const run = async () => {
    if (!wallet || !client || !address) return;
    setBusy(true);
    const steps: { ids: string[]; to: Address; data: Hex; label: string }[] =
      allVault && batch
        ? [{ ids: actions.map((a) => a.id), to: vault!, data: encVault("multicall", [actions.map((a) => a.data)]), label: "vault.multicall" }]
        : actions.map((a) => ({ ids: [a.id], to: a.to, data: a.data, label: a.label }));
    for (const [n, step] of steps.entries()) {
      const set = (s: Status[string]) => setStatus((p) => ({ ...p, ...Object.fromEntries(step.ids.map((id) => [id, s])) }));
      try {
        set({ state: "sending", info: "Simulating" });
        await simulateWithRetry(client, address, step.to, step.data, n === 0 ? 1 : 6);
        set({ state: "sending", info: "Confirm in wallet" });
        const hash = await wallet.sendTransaction({ to: step.to, data: step.data, chain, account: address });
        set({ state: "sending", info: "Waiting for confirmation", hash });
        const r = await client.waitForTransactionReceipt({ hash });
        if (r.status !== "success") throw new Error("Transaction reverted");
        set({ state: "done", hash });
        step.ids.forEach((id) => remove(id));
      } catch (e) {
        let info = errorText(e);
        if (/Unauthorized/.test(info)) {
          const roles = [...new Set(actions.filter((a) => step.ids.includes(a.id)).map((a) => a.role).filter((r) => r && r !== "Anyone"))];
          info += `: the sending wallet doesn't have the role this needs${roles.length ? ` (${roles.join(", ")})` : ""}. Send it from the wallet or Safe that holds the role, or grant the role first.`;
        }
        set({ state: "failed", info });
        break;
      }
    }
    setBusy(false);
    qc.invalidateQueries();
  };

  const failures = Object.entries(status).filter(([, s]) => s.state !== "done");
  return (
    <div className="exec">
      <p className="small">Sending from <Addr a={address} />. Each step is simulated first, and the queue stops at the first failure.</p>
      {allVault && (
        <label className="check">
          <input type="checkbox" checked={batch} onChange={(e) => setBatch(e.target.checked)} /> Batch all {actions.length} vault calls in one transaction (vault.multicall)
        </label>
      )}
      <Button kind="primary" disabled={busy} onClick={run}>{busy ? "Sending…" : `Send ${allVault && batch ? "1 transaction" : `${actions.length} transaction${actions.length > 1 ? "s" : ""}`}`}</Button>
      {failures.map(([id, s]) => (
        <div key={id} className={`small ${s.state === "failed" ? "danger" : "muted"}`}>
          {actions.find((a) => a.id === id)?.label ?? "step"}: {s.info} {s.hash && <a href={explorerTx(s.hash)} target="_blank" rel="noreferrer">tx</a>}
        </div>
      ))}
    </div>
  );
}

function SafeExec({ actions }: { actions: Action[] }) {
  const client = usePublicClient() as PublicClient | undefined;
  const { address, chainId } = useAccount();
  const { data: wallet } = useWalletClient();
  const { switchChain } = useSwitchChain();
  const qc = useQueryClient();
  const clear = useStore((s) => s.clear);
  const safeStored = useStore((s) => s.safe);
  const setSafe = useStore((s) => s.setSafe);
  const [safeIn, setSafeIn] = useState<string>(safeStored ?? "");
  const safe = asAddress(safeIn);
  const [pkg, setPkg] = useState<SafePackage | undefined>();
  const [importCode, setImportCode] = useState("");
  const [msg, setMsg] = useState("");
  const [nonceIn, setNonceIn] = useState("");

  const info = useQuery({
    queryKey: ["safe", safe],
    enabled: Boolean(client && safe),
    queryFn: async () => {
      const [owners, threshold, nonce, version] = await readMany(client!, [
        { address: safe!, abi: safeAbi, functionName: "getOwners" },
        { address: safe!, abi: safeAbi, functionName: "getThreshold" },
        { address: safe!, abi: safeAbi, functionName: "nonce" },
        { address: safe!, abi: safeAbi, functionName: "VERSION" },
      ]);
      if (!owners) throw new Error("Not a Safe on RISE");
      return { owners: owners as Address[], threshold: Number(threshold), nonce: nonce as bigint, version: version as string };
    },
  });

  const hash = useMemo(() => (pkg ? safeTxHash(chain.id, pkg.safe, pkg.tx) : undefined), [pkg]);
  const isOwner = Boolean(address && info.data?.owners.some((o) => o.toLowerCase() === address.toLowerCase()));
  const signedByMe = Boolean(address && pkg?.sigs.some((s) => s.signer.toLowerCase() === address.toLowerCase()));
  const sigCount = (pkg?.sigs.length ?? 0) + (isOwner && !signedByMe ? 1 : 0);
  const ready = info.data && sigCount >= info.data.threshold;
  const stale = pkg && info.data && pkg.tx.nonce < info.data.nonce;

  const build = () => {
    if (!safe || !info.data) return;
    setSafe(safe);
    const nonce = nonceIn ? BigInt(nonceIn) : info.data.nonce;
    setPkg({ v: 1, chainId: chain.id, safe, tx: buildSafeTx(actions, nonce), labels: actions.map((a) => a.label), sigs: [] });
    setMsg("");
  };
  const sign = async () => {
    if (!wallet || !pkg || !address) return;
    try {
      const signature = await wallet.signTypedData({ account: address, ...safeTypedData(chain.id, pkg.safe, pkg.tx) });
      setPkg({ ...pkg, sigs: [...pkg.sigs.filter((s) => s.signer.toLowerCase() !== address.toLowerCase()), { signer: address, signature }] });
      setMsg("Signed. Copy the share code to the next signer.");
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const importPkg = () => {
    try {
      const other = decodePackage(importCode);
      if (!pkg) {
        setPkg(other);
        setSafeIn(other.safe);
        setMsg(`Loaded a Safe transaction with ${other.sigs.length} signature(s): ${other.labels.join("; ")}`);
      } else {
        if (safeTxHash(chain.id, other.safe, other.tx) !== hash) throw new Error("That code is for a different Safe transaction");
        const merged = [...pkg.sigs];
        for (const s of other.sigs) if (!merged.some((m) => m.signer.toLowerCase() === s.signer.toLowerCase())) merged.push(s);
        setPkg({ ...pkg, sigs: merged });
        setMsg(`Merged. ${merged.length} signature(s).`);
      }
      setImportCode("");
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const execute = async () => {
    if (!wallet || !pkg || !client || !address) return;
    const sigs = [...pkg.sigs];
    if (isOwner && !signedByMe) sigs.push({ signer: address, signature: approvedBySender(address) });
    const t = pkg.tx;
    const data = encodeFunctionData({ abi: safeAbi, functionName: "execTransaction", args: [t.to, t.value, t.data, t.operation, t.safeTxGas, t.baseGas, t.gasPrice, t.gasToken, t.refundReceiver, combineSignatures(sigs)] });
    try {
      setMsg("Simulating");
      await simulateWithRetry(client, address, pkg.safe, data);
      const h = await wallet.sendTransaction({ to: pkg.safe, data, chain, account: address });
      setMsg("Waiting for confirmation");
      const r = await client.waitForTransactionReceipt({ hash: h });
      if (r.status !== "success") throw new Error("Reverted");
      const executed = r.logs.some((l) => l.address.toLowerCase() === pkg.safe.toLowerCase() && l.topics[0] === "0x442e715f626346e8c54381002da614f62bee8d27386535b2521ec8540898556e");
      setMsg(executed ? "Executed by the Safe." : "Sent, but the Safe reported the inner call failed. Check the explorer.");
      if (executed) { clear(); setPkg(undefined); }
      qc.invalidateQueries();
    } catch (e) {
      setMsg(errorText(e));
    }
  };

  return (
    <div className="exec">
      <Note>RISE isn&apos;t on Safe&apos;s transaction service, so signatures are collected here: each owner opens this console, imports the share code, signs, and passes the new code on. Any owner can execute once the threshold is met; the executing owner counts as a signer.</Note>
      <Row><Field label="Safe address" grow><AddressInput value={safeIn} onChange={setSafeIn} /></Field></Row>
      {info.error && <p className="danger small">{errorText(info.error)}</p>}
      {info.data && (
        <p className="small">Safe {info.data.version} · {info.data.threshold} of {info.data.owners.length} · nonce {info.data.nonce.toString()} {isOwner ? <Badge tone="ok">you are an owner</Badge> : address ? <Badge tone="warn">connected wallet is not an owner</Badge> : null}</p>
      )}
      <Row>
        <Field label="Nonce (optional)"><Input value={nonceIn} onChange={(e) => setNonceIn(e.target.value)} placeholder={info.data?.nonce.toString() ?? ""} /></Field>
        <Button kind="primary" disabled={!info.data} onClick={build}>{pkg ? "Rebuild from queue" : "Build Safe transaction"}</Button>
      </Row>
      {pkg && (
        <div className="safe-box">
          <p className="small">{pkg.labels.length} call{pkg.labels.length > 1 ? "s" : ""} {pkg.tx.operation === 1 ? "via MultiSendCallOnly" : ""} · nonce {pkg.tx.nonce.toString()}</p>
          <p className="small">Safe tx hash <code>{hash}</code></p>
          <p className="small">Signatures: {pkg.sigs.map((s) => short(s.signer)).join(", ") || "none"} ({sigCount}/{info.data?.threshold ?? "?"} incl. you as executor)</p>
          {stale && <p className="danger small">The Safe&apos;s nonce has moved past this transaction. Rebuild it.</p>}
          {chainId !== chain.id && address && <Button onClick={() => switchChain({ chainId: chain.id })}>Switch wallet to RISE</Button>}
          <Row>
            <Button disabled={!isOwner || signedByMe} onClick={sign}>{signedByMe ? "Signed" : "Sign"}</Button>
            <Button onClick={() => navigator.clipboard.writeText(encodePackage(pkg)).then(() => setMsg("Share code copied"))}>Copy share code</Button>
            <Button kind="primary" disabled={!ready || !isOwner || Boolean(stale)} onClick={execute}>Execute</Button>
          </Row>
        </div>
      )}
      <Field label="Import a share code from another signer">
        <textarea className="input" rows={3} value={importCode} onChange={(e) => setImportCode(e.target.value)} />
      </Field>
      <Button disabled={!importCode.trim()} onClick={importPkg}>Import</Button>
      {msg && <p className="small">{msg}</p>}
    </div>
  );
}

function ExportExec({ actions }: { actions: Action[] }) {
  const safe = useStore((s) => s.safe);
  const download = () => {
    const json = txBuilderJson(chain.id, safe, actions, "RISE curator console batch");
    const blob = new Blob([JSON.stringify(json, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `rise-curator-batch-${Date.now()}.json`;
    a.click();
  };
  const raw = actions.map((a) => ({ to: a.to, value: (a.value ?? BigInt(0)).toString(), data: a.data, label: a.label }));
  return (
    <div className="exec">
      <Button kind="primary" onClick={download}>Download Safe Transaction Builder JSON</Button>
      <Button onClick={() => navigator.clipboard.writeText(JSON.stringify(raw, null, 2))}>Copy raw calls</Button>
      <p className="muted small">The batch file loads in any Safe interface that supports RISE (chain 4153). Raw calls work with cast or a script.</p>
    </div>
  );
}
/* eslint-enable @typescript-eslint/no-explicit-any */
