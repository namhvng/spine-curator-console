import type { Address, Hex } from "viem";
import { decodeFunctionData, encodeFunctionData, toFunctionSelector, type AbiFunction } from "viem";
import { vaultV2Abi } from "./abis/vaultV2Abi";
import { adapterAbi } from "./abis/adapterAbi";
import { morphoAbi } from "./abis/morphoAbi";
import { publicAllocatorAbi } from "./abis/publicAllocatorAbi";
import { vaultV2FactoryAbi } from "./abis/vaultV2FactoryAbi";
import { adapterFactoryAbi } from "./abis/adapterFactoryAbi";
import { erc20Abi } from "./abis/erc20Abi";

export type Role = "Owner" | "Curator" | "Allocator" | "Sentinel" | "Curator or Sentinel" | "Allocator or Sentinel" | "Anyone" | "Token holder";

export type Action = {
  id: string;
  label: string;
  to: Address;
  data: Hex;
  value?: bigint;
  role?: Role;
};

let counter = 0;
export function makeAction(label: string, to: Address, data: Hex, role?: Role, value?: bigint): Action {
  counter += 1;
  return { id: `${Date.now()}-${counter}`, label, to, data, value, role };
}

// ---- Vault V2 functions that go through the curator timelock (submit, wait, execute) ----
export const VAULT_TIMELOCKED = [
  "setIsAllocator",
  "setReceiveSharesGate",
  "setSendSharesGate",
  "setReceiveAssetsGate",
  "setSendAssetsGate",
  "setAdapterRegistry",
  "addAdapter",
  "removeAdapter",
  "increaseTimelock",
  "decreaseTimelock",
  "abdicate",
  "setPerformanceFee",
  "setManagementFee",
  "setPerformanceFeeRecipient",
  "setManagementFeeRecipient",
  "increaseAbsoluteCap",
  "increaseRelativeCap",
  "setForceDeallocatePenalty",
] as const;
export type VaultTimelocked = (typeof VAULT_TIMELOCKED)[number];

export const ADAPTER_TIMELOCKED = ["increaseTimelock", "decreaseTimelock", "abdicate", "setSkimRecipient", "burnShares"] as const;

function fnItem(abi: readonly unknown[], name: string): AbiFunction {
  const item = (abi as AbiFunction[]).find((x) => x.type === "function" && x.name === name);
  if (!item) throw new Error(`Unknown function ${name}`);
  return item;
}

export function selectorOf(abi: readonly unknown[], name: string): Hex {
  return toFunctionSelector(fnItem(abi, name));
}

export const VAULT_SELECTORS: { name: VaultTimelocked; selector: Hex }[] = VAULT_TIMELOCKED.map((name) => ({
  name,
  selector: selectorOf(vaultV2Abi, name),
}));
export const ADAPTER_SELECTORS = ADAPTER_TIMELOCKED.map((name) => ({ name, selector: selectorOf(adapterAbi, name) }));

export function selectorName(selector: string, scope: "vault" | "adapter" = "vault"): string {
  const list = scope === "vault" ? VAULT_SELECTORS : ADAPTER_SELECTORS;
  return list.find((s) => s.selector.toLowerCase() === selector.toLowerCase())?.name ?? selector;
}

// ---- Encoding helpers ----
/* eslint-disable @typescript-eslint/no-explicit-any */
export function encVault(fn: string, args: readonly any[]): Hex {
  return encodeFunctionData({ abi: vaultV2Abi, functionName: fn as any, args: args as any });
}
export function encAdapter(fn: string, args: readonly any[]): Hex {
  return encodeFunctionData({ abi: adapterAbi, functionName: fn as any, args: args as any });
}
export function encMorpho(fn: string, args: readonly any[]): Hex {
  return encodeFunctionData({ abi: morphoAbi, functionName: fn as any, args: args as any });
}
export function encPA(fn: string, args: readonly any[]): Hex {
  return encodeFunctionData({ abi: publicAllocatorAbi, functionName: fn as any, args: args as any });
}
export function encErc20(fn: string, args: readonly any[]): Hex {
  return encodeFunctionData({ abi: erc20Abi, functionName: fn as any, args: args as any });
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Timelocked vault call: the curator submits the calldata, then anyone executes it once the timelock has passed. */
export function vaultSubmit(vault: Address, label: string, inner: Hex): Action {
  return makeAction(`Submit: ${label}`, vault, encVault("submit", [inner]), "Curator");
}
export function vaultExecute(vault: Address, label: string, inner: Hex): Action {
  return makeAction(`Execute: ${label}`, vault, inner, "Anyone");
}
export function vaultRevoke(vault: Address, label: string, inner: Hex): Action {
  return makeAction(`Revoke: ${label}`, vault, encVault("revoke", [inner]), "Curator or Sentinel");
}
export function adapterSubmit(adapter: Address, label: string, inner: Hex): Action {
  return makeAction(`Adapter submit: ${label}`, adapter, encAdapter("submit", [inner]), "Curator");
}
export function adapterExecute(adapter: Address, label: string, inner: Hex): Action {
  return makeAction(`Adapter execute: ${label}`, adapter, inner, "Anyone");
}
export function adapterRevoke(adapter: Address, label: string, inner: Hex): Action {
  return makeAction(`Adapter revoke: ${label}`, adapter, encAdapter("revoke", [inner]), "Curator or Sentinel");
}

// ---- Decoding for the review list ----
const KNOWN_ABIS = [vaultV2Abi, adapterAbi, morphoAbi, publicAllocatorAbi, vaultV2FactoryAbi, adapterFactoryAbi, erc20Abi];

export function describeCall(data: Hex): string {
  for (const abi of KNOWN_ABIS) {
    try {
      const d = decodeFunctionData({ abi, data });
      const args = (d.args ?? []).map(fmtArg).join(", ");
      return `${d.functionName}(${args})`;
    } catch {
      /* try next */
    }
  }
  return data.slice(0, 10);
}

function fmtArg(a: unknown): string {
  if (typeof a === "bigint") return a.toString();
  if (typeof a === "string") return a.length > 66 ? `${a.slice(0, 18)}…(${(a.length - 2) / 2} bytes)` : a;
  if (Array.isArray(a)) return `[${a.map(fmtArg).join(", ")}]`;
  if (a && typeof a === "object") return `{${Object.values(a).map(fmtArg).join(", ")}}`;
  return String(a);
}
