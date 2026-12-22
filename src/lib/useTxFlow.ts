"use client";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Address, Hex, PublicClient } from "viem";
import { BaseError, ContractFunctionRevertedError, decodeErrorResult } from "viem";
import { useAccount, usePublicClient, useWalletClient } from "wagmi";
import { chain } from "./config";
import { vaultV2Abi } from "./abis/vaultV2Abi";
import { morphoAbi } from "./abis/morphoAbi";
import { reportError } from "./api";
import { simulateWithRetry } from "./simulate";

export type Step = { label: string; to: Address; data: Hex };
export type StepState = "todo" | "now" | "done" | "fail";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function txError(e: any): string {
  if (e instanceof BaseError) {
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (revert?.data?.errorName) return revert.data.errorName;
    const raw = (e.walk((x: any) => typeof x?.data === "string" && x.data.startsWith("0x")) as any)?.data as Hex | undefined;
    if (raw && raw.length >= 10) {
      for (const abi of [vaultV2Abi, morphoAbi]) {
        try {
          return decodeErrorResult({ abi, data: raw }).errorName;
        } catch {
          /* next */
        }
      }
    }
    const msg = e.shortMessage || e.message;
    const m = /reverted with reason string '([^']+)'|execution reverted: ([^\n]+)/.exec(e.message);
    return m ? (m[1] ?? m[2]) : msg;
  }
  return e?.message ?? String(e);
}

/** Runs a list of transactions one by one from the connected wallet: simulate, send, wait. */
export function useTxFlow() {
  const { address } = useAccount();
  const { data: wallet } = useWalletClient();
  const client = usePublicClient() as PublicClient | undefined;
  const qc = useQueryClient();
  const [steps, setSteps] = useState<Step[]>([]);
  const [state, setState] = useState<StepState[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (list: Step[]) => {
    if (!wallet || !client || !address) return false;
    setSteps(list);
    setState(list.map(() => "todo"));
    setError("");
    setBusy(true);
    for (let i = 0; i < list.length; i++) {
      setState((s) => s.map((x, j) => (j === i ? "now" : x)));
      try {
        // first step: one quick check; later steps depend on the previous one, so allow for a lagging node
        await simulateWithRetry(client, address, list[i].to, list[i].data, i === 0 ? 1 : 6);
        const hash = await wallet.sendTransaction({ to: list[i].to, data: list[i].data, chain, account: address });
        const r = await client.waitForTransactionReceipt({ hash });
        if (r.status !== "success") throw new Error("Transaction reverted");
        setState((s) => s.map((x, j) => (j === i ? "done" : x)));
      } catch (e) {
        setState((s) => s.map((x, j) => (j === i ? "fail" : x)));
        const msg = txError(e);
        setError(msg);
        if (!/user rejected|user denied|rejected the request/i.test(msg)) reportError("tx_revert", msg, { step: list[i].label, to: list[i].to });
        setBusy(false);
        qc.invalidateQueries();
        return false;
      }
    }
    setBusy(false);
    qc.invalidateQueries();
    return true;
  };
  return { run, steps, state, error, busy, reset: () => { setSteps([]); setState([]); setError(""); } };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
