"use client";
import type { ReactNode } from "react";
import { useAccount, useConnect, useSwitchChain } from "wagmi";
import { chain } from "@/lib/config";
import type { Step, StepState } from "@/lib/useTxFlow";

export function SearchBox({ value, onChange, placeholder, label }: { value: string; onChange: (v: string) => void; placeholder: string; label: string }) {
  return (
    <label className="search">
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <path d="m11 11 3.5 3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoComplete="off" aria-label={label} />
    </label>
  );
}

export function DemoNote({ children }: { children?: ReactNode }) {
  return (
    <div className="demo">
      {children ?? (
        <>
          <b>Preview.</b> No live vault is listed yet, so these pages show sample figures. Open a vault by address, or set NEXT_PUBLIC_VAULTS, to see live data from RISE.
        </>
      )}
    </div>
  );
}

export function Back({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="back" href={href}>
      ← {children}
    </a>
  );
}

export function TxSteps({ steps, state, error }: { steps: Step[]; state: StepState[]; error: string }) {
  if (!steps.length) return null;
  const mark = (s: StepState) => (s === "done" ? "✓" : s === "fail" ? "✕" : s === "now" ? "Confirm in wallet…" : "");
  return (
    <>
      <ul className="steps">
        {steps.map((s, i) => (
          <li key={i} className={state[i]}>
            <span>
              {i + 1}. {s.label}
            </span>
            <span>{mark(state[i])}</span>
          </li>
        ))}
      </ul>
      {error && <div className="err">{error}</div>}
    </>
  );
}

/** Before an action: connect a wallet, then make sure it is on RISE. */
export function useWalletGate() {
  const { isConnected, chainId, address } = useAccount();
  const { connect, connectors, isPending } = useConnect();
  const { switchChain } = useSwitchChain();
  if (!isConnected)
    return { ready: false as const, address, label: isPending ? "Connecting…" : "Connect wallet", act: () => connectors[0] && connect({ connector: connectors[0], chainId: chain.id }) };
  if (chainId !== chain.id) return { ready: false as const, address, label: "Switch to RISE", act: () => switchChain({ chainId: chain.id }) };
  return { ready: true as const, address, label: "", act: () => {} };
}
