import type { Hex } from "viem";
import { decodeAbiParameters, decodeFunctionData, zeroAddress } from "viem";
import { vaultV2Abi } from "./abis/vaultV2Abi";
import { adapterAbi } from "./abis/adapterAbi";
import { ADAPTER_SELECTORS, VAULT_SELECTORS } from "./actions";
import { ADDR } from "./config";
import { fmtAmount, fmtDuration, perSecondToApr, short } from "./format";
import type { VaultSnapshot } from "./reader";

/** What each timelocked function controls, in plain words. */
export const FN_INFO: Record<string, { title: string; what: string }> = {
  setIsAllocator: { title: "Allocators", what: "Add or remove who can move funds between markets" },
  setReceiveSharesGate: { title: "Receive-shares gate", what: "Who can receive vault shares" },
  setSendSharesGate: { title: "Send-shares gate", what: "Who can send vault shares" },
  setReceiveAssetsGate: { title: "Receive-assets gate", what: "Who can withdraw assets" },
  setSendAssetsGate: { title: "Send-assets gate", what: "Who can deposit" },
  setAdapterRegistry: { title: "Adapter registry", what: "Which adapters the vault may use" },
  addAdapter: { title: "Add adapter", what: "Connect a new adapter (a route to markets)" },
  removeAdapter: { title: "Remove adapter", what: "Disconnect an adapter" },
  increaseTimelock: { title: "Lengthen a timelock", what: "Make another function slower to change" },
  decreaseTimelock: { title: "Shorten a timelock", what: "Waits for the timelock of the function being shortened" },
  abdicate: { title: "Abdicate", what: "Disable a function forever" },
  setPerformanceFee: { title: "Performance fee", what: "Share of interest taken as fee" },
  setManagementFee: { title: "Management fee", what: "Yearly fee on assets" },
  setPerformanceFeeRecipient: { title: "Performance fee recipient", what: "Who receives the performance fee" },
  setManagementFeeRecipient: { title: "Management fee recipient", what: "Who receives the management fee" },
  increaseAbsoluteCap: { title: "Raise absolute caps", what: "Allow more funds into a market, collateral or adapter" },
  increaseRelativeCap: { title: "Raise relative caps", what: "Allow a larger share of the vault in a market" },
  setForceDeallocatePenalty: { title: "Force-withdraw penalty", what: "Fee depositors pay to pull funds out of a market themselves" },
  setSkimRecipient: { title: "Skim recipient", what: "Who receives reward tokens sent to the adapter" },
  burnShares: { title: "Write off a market", what: "Drop the adapter's position in a failed market" },
};

export const fnTitle = (name: string) => FN_INFO[name]?.title ?? name;

const selName = (sel: string, scope: "vault" | "adapter") =>
  (scope === "vault" ? VAULT_SELECTORS : ADAPTER_SELECTORS).find((s) => s.selector.toLowerCase() === sel.toLowerCase())?.name ?? sel;

function capLabel(snap: VaultSnapshot, idData: Hex): string {
  const c = snap.caps.find((x) => x.idData.toLowerCase() === idData.toLowerCase());
  if (c) return c.label;
  try {
    const [tag, addr] = decodeAbiParameters([{ type: "string" }, { type: "address" }], idData) as [string, string];
    return `${tag} ${short(addr)}`;
  } catch {
    return `${idData.slice(0, 10)}…`;
  }
}
const who = (a: string) => (a.toLowerCase() === zeroAddress ? "none" : a.toLowerCase() === ADDR.publicAllocator.toLowerCase() ? "Public Allocator" : short(a));

/** One line that says what a submitted (timelocked) call will do once accepted. */
/** `past`: for history rows, show only the value set (today's value is no longer the "before"). */
export function describePending(snap: VaultSnapshot, data: Hex, scope: "vault" | "adapter", past = false): { title: string; detail: string } {
  const d = snap.asset.decimals;
  const sym = snap.asset.symbol;
  try {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const dec = decodeFunctionData({ abi: (scope === "vault" ? vaultV2Abi : adapterAbi) as any, data }) as { functionName: string; args: readonly any[] };
    const a = dec.args ?? [];
    const fn = dec.functionName;
    const title = fnTitle(fn);
    const cur = (idData: Hex) => (past ? undefined : snap.caps.find((x) => x.idData.toLowerCase() === idData.toLowerCase()));
    const from = (v: string | undefined) => (past || v === undefined ? "→ " : `${v} → `);
    switch (fn) {
      case "increaseAbsoluteCap": {
        const c = cur(a[0]);
        return { title, detail: `${capLabel(snap, a[0])}: ${from(c && fmtAmount(c.absoluteCap, d))}${fmtAmount(a[1], d)} ${sym}` };
      }
      case "increaseRelativeCap": {
        const c = cur(a[0]);
        const pc = (v: bigint) => `${(Number(v) / 1e16).toFixed(2)}%`;
        return { title, detail: `${capLabel(snap, a[0])}: ${from(c && pc(c.relativeCap))}${pc(a[1])} of vault` };
      }
      case "setIsAllocator":
        return { title, detail: `${a[1] ? "Add" : "Remove"} ${who(a[0])}` };
      case "setReceiveSharesGate": case "setSendSharesGate": case "setReceiveAssetsGate": case "setSendAssetsGate": case "setAdapterRegistry":
      case "setPerformanceFeeRecipient": case "setManagementFeeRecipient": case "setSkimRecipient":
        return { title, detail: `Set to ${who(a[0])}` };
      case "addAdapter": case "removeAdapter":
        return { title, detail: who(a[0]) };
      case "increaseTimelock": case "decreaseTimelock": {
        const target = selName(a[0], scope);
        const list = scope === "vault" ? snap.timelocks : snap.adapters.find((x) => x.isBlue)?.timelocks ?? [];
        const now = list.find((t) => t.selector.toLowerCase() === String(a[0]).toLowerCase())?.timelock;
        return { title, detail: `${fnTitle(target)}: ${from(now === undefined ? undefined : fmtDuration(now))}${fmtDuration(a[1])}` };
      }
      case "abdicate":
        return { title, detail: `${fnTitle(selName(a[0], scope))} can never be called again` };
      case "setPerformanceFee":
        return { title, detail: `${from(`${(Number(snap.performanceFee) / 1e16).toFixed(2)}%`)}${(Number(a[0]) / 1e16).toFixed(2)}%` };
      case "setManagementFee":
        return { title, detail: `${from(`${(perSecondToApr(snap.managementFee) * 100).toFixed(2)}%`)}${(perSecondToApr(a[0]) * 100).toFixed(2)}% a year` };
      case "setForceDeallocatePenalty":
        return { title, detail: `Adapter ${short(a[0])}: ${(Number(a[1]) / 1e16).toFixed(2)}%` };
      case "burnShares":
        return { title, detail: `Market ${String(a[0]).slice(0, 10)}…` };
      default:
        return { title, detail: "" };
    }
    /* eslint-enable @typescript-eslint/no-explicit-any */
  } catch {
    return { title: data.slice(0, 10), detail: "Could not decode" };
  }
}
