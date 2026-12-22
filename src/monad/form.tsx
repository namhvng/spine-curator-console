"use client";
import type { ReactNode } from "react";
import { isAddress, parseUnits } from "viem";

export function F({ label, unit, value, onChange, hint, bad, wide, placeholder, type }: { label: string; unit?: string; value: string; onChange: (v: string) => void; hint?: ReactNode; bad?: string | false; wide?: boolean; placeholder?: string; type?: string }) {
  return (
    <label className={wide ? "wide" : ""}>
      <span>{label}{unit && <span className="hint"> ({unit})</span>}</span>
      <input className={`input ${bad ? "invalid" : ""}`} type={type ?? "text"} value={value} placeholder={placeholder} spellCheck={false} autoComplete="off" onChange={(e) => onChange(e.target.value)} />
      {(bad || hint) && <em className={bad ? "bad" : ""}>{bad || hint}</em>}
    </label>
  );
}
export const num = (s: string) => (s.trim() === "" ? NaN : Number(s.replace(/,/g, "")));
export const amount = (s: string, d: number): bigint | undefined => { try { const x = s.replace(/,/g, "").trim(); return x && Number(x) >= 0 ? parseUnits(x, d) : undefined; } catch { return undefined; } };
export const bps = (s: string) => { const n = Math.round(num(s) * 100); return Number.isFinite(n) && n >= 0 && n <= 10000 ? n : undefined; };
export const addrBad = (s: string) => Boolean(s.trim()) && !isAddress(s.trim()) && "Not a valid address";
/** A date and time typed as UTC, in Unix seconds. */
export const utc = (s: string) => { const t = Date.parse(`${s}Z`); return Number.isFinite(t) ? Math.floor(t / 1000) : 0; };
