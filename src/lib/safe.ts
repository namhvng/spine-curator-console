import type { Address, Hex } from "viem";
import { concat, encodeFunctionData, encodePacked, hashTypedData, pad, size, zeroAddress } from "viem";
import { multiSendCallOnlyAbi } from "./abis/multiSendCallOnlyAbi";
import type { Action } from "./actions";
import { ADDR } from "./config";

export type SafeTx = {
  to: Address;
  value: bigint;
  data: Hex;
  operation: 0 | 1;
  safeTxGas: bigint;
  baseGas: bigint;
  gasPrice: bigint;
  gasToken: Address;
  refundReceiver: Address;
  nonce: bigint;
};

export type SafeSig = { signer: Address; signature: Hex };

export type SafePackage = {
  v: 1;
  chainId: number;
  safe: Address;
  tx: SafeTx;
  labels: string[];
  sigs: SafeSig[];
};

/** Packs actions for MultiSendCallOnly (each call: operation=0, to, value, data length, data). */
export function encodeMultiSend(actions: Action[]): Hex {
  const packed = actions.map((a) =>
    encodePacked(
      ["uint8", "address", "uint256", "uint256", "bytes"],
      [0, a.to, a.value ?? BigInt(0), BigInt(size(a.data)), a.data],
    ),
  );
  return encodeFunctionData({ abi: multiSendCallOnlyAbi, functionName: "multiSend", args: [concat(packed)] });
}

export function buildSafeTx(actions: Action[], nonce: bigint): SafeTx {
  const base = {
    safeTxGas: BigInt(0),
    baseGas: BigInt(0),
    gasPrice: BigInt(0),
    gasToken: zeroAddress,
    refundReceiver: zeroAddress,
    nonce,
  };
  if (actions.length === 1) {
    const a = actions[0];
    return { ...base, to: a.to, value: a.value ?? BigInt(0), data: a.data, operation: 0 };
  }
  return { ...base, to: ADDR.multiSendCallOnly, value: BigInt(0), data: encodeMultiSend(actions), operation: 1 };
}

export const SAFE_TX_TYPES = {
  SafeTx: [
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "data", type: "bytes" },
    { name: "operation", type: "uint8" },
    { name: "safeTxGas", type: "uint256" },
    { name: "baseGas", type: "uint256" },
    { name: "gasPrice", type: "uint256" },
    { name: "gasToken", type: "address" },
    { name: "refundReceiver", type: "address" },
    { name: "nonce", type: "uint256" },
  ],
} as const;

export function safeTypedData(chainId: number, safe: Address, tx: SafeTx) {
  return {
    domain: { chainId, verifyingContract: safe },
    types: SAFE_TX_TYPES,
    primaryType: "SafeTx" as const,
    message: tx,
  };
}

export function safeTxHash(chainId: number, safe: Address, tx: SafeTx): Hex {
  return hashTypedData(safeTypedData(chainId, safe, tx));
}

/** Pre-validated signature for an owner who sends execTransaction themselves (v = 1). */
export function approvedBySender(owner: Address): Hex {
  return concat([pad(owner, { size: 32 }), pad("0x00", { size: 32 }), "0x01"]);
}

/** Safe requires signatures sorted by signer address, ascending. */
export function combineSignatures(sigs: SafeSig[]): Hex {
  const sorted = [...sigs].sort((a, b) => (BigInt(a.signer) < BigInt(b.signer) ? -1 : 1));
  return concat(sorted.map((s) => s.signature));
}

// ---- Sharing a pending Safe transaction between signers (no Safe transaction service on RISE) ----
function toJson(pkg: SafePackage): string {
  return JSON.stringify(pkg, (_k, v) => (typeof v === "bigint" ? `${v.toString()}n` : v));
}
function fromJson(s: string): SafePackage {
  return JSON.parse(s, (_k, v) => (typeof v === "string" && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v));
}
export function encodePackage(pkg: SafePackage): string {
  return btoa(unescape(encodeURIComponent(toJson(pkg))));
}
export function decodePackage(code: string): SafePackage {
  const pkg = fromJson(decodeURIComponent(escape(atob(code.trim()))));
  if (pkg.v !== 1 || !pkg.safe || !pkg.tx) throw new Error("Not a curator console Safe package");
  return pkg;
}

/** Safe Transaction Builder batch file. */
export function txBuilderJson(chainId: number, safe: Address | undefined, actions: Action[], name: string) {
  return {
    version: "1.0",
    chainId: String(chainId),
    createdAt: Date.now(),
    meta: {
      name,
      description: actions.map((a) => a.label).join(" | "),
      txBuilderVersion: "1.16.5",
      createdFromSafeAddress: safe ?? "",
      createdFromOwnerAddress: "",
    },
    transactions: actions.map((a) => ({
      to: a.to,
      value: (a.value ?? BigInt(0)).toString(),
      data: a.data,
      contractMethod: null,
      contractInputsValues: null,
    })),
  };
}
