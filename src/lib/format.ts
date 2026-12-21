import { formatUnits, isAddress, parseUnits, type Address, zeroAddress } from "viem";
import { EXPLORER } from "./config";

export const short = (a?: string) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");
export const isZero = (a?: string) => !a || a.toLowerCase() === zeroAddress;
export const explorerAddr = (a: string) => `${EXPLORER}/address/${a}`;
export const explorerTx = (h: string) => `${EXPLORER}/tx/${h}`;

export function fmtAmount(v: bigint | undefined, decimals: number, maxFrac = 2): string {
  if (v === undefined) return "—";
  const s = formatUnits(v, decimals);
  const [i, f = ""] = s.split(".");
  const int = BigInt(i).toLocaleString("en-US");
  const frac = f.slice(0, maxFrac).replace(/0+$/, "");
  return frac ? `${int}.${frac}` : int;
}
export const fmtPct = (x: number, digits = 2) => (Number.isFinite(x) ? `${(x * 100).toFixed(digits)}%` : "—");
export const wadPct = (v: bigint | undefined, digits = 2) => (v === undefined ? "—" : `${(Number(v) / 1e16).toFixed(digits)}%`);
export const SECONDS_PER_YEAR = BigInt(31_536_000);
export const perSecondToApr = (v: bigint) => (Number(v) * 31_536_000) / 1e18;

export function fmtDuration(sec: bigint | number): string {
  const s = Number(sec);
  if (s === 0) return "none";
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return [d && `${d}d`, h && `${h}h`, m && `${m}m`].filter(Boolean).join(" ") || `${s}s`;
}

/** "12.5" percent -> WAD (0.125e18). */
export function pctToWad(p: string): bigint {
  return parseUnits(p.trim() || "0", 16);
}
export function safeParseUnits(v: string, decimals: number): bigint | undefined {
  try {
    if (!v.trim()) return undefined;
    return parseUnits(v.trim(), decimals);
  } catch {
    return undefined;
  }
}
export const asAddress = (v: string): Address | undefined => (isAddress(v.trim()) ? (v.trim() as Address) : undefined);

export function durationToSeconds(days: string, hours: string): bigint {
  const d = Number(days || 0);
  const h = Number(hours || 0);
  return BigInt(Math.round(d * 86400 + h * 3600));
}
