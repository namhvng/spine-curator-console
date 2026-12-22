"use client";
import type { ReactNode } from "react";
import { formatUnits } from "viem";

// ---- number formatting (same rules as SpineSim) ----
export const nf = (n: number, d = 2) => Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
export const fmt = (n: number) => {
  const a = Math.abs(n);
  if (!Number.isFinite(n)) return "—";
  if (n === 0) return "0.00";
  return a >= 999999500 ? nf(n / 1e9, 3) + "B" : a >= 999999.5 ? nf(n / 1e6, 3) + "M" : a >= 1e3 ? nf(n, 0) : a >= 1 ? nf(n, 2) : nf(n, 4);
};
export const pct = (x: number, d = 2) => (Number.isFinite(x) ? nf(x * 100, d) + "%" : "—");
export const lp = (x: number) => +(x * 100).toFixed(2) + "%";
export const tok = (v: bigint | undefined, decimals: number) => (v === undefined ? 0 : Number(formatUnits(v, decimals)));
export const fa = (v: bigint | undefined, decimals: number, sym: string) => `${fmt(tok(v, decimals))} ${sym}`;
export const isStable = (sym: string) => /^(USDC|USDT|DAI|USDR|USDE|USD.*)$/i.test(sym);
export const usd = (n: number) => (n < 0 ? "-$" : "$") + fmt(Math.abs(n));
export const fmtP = (x?: number) => (!x || !(x > 0) ? "—" : x >= 100 ? nf(x, 2) : x >= 1 ? nf(x, 4) : Number(x.toPrecision(4)).toString());
export const shortAddr = (a?: string) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");

/** Parses "250k", "1.5m", "1,000" like SpineSim; returns NaN when invalid. */
export function parseAmt(v: string): number {
  const s = v.toLowerCase().replace(/[\s,_$]/g, "");
  const m = s.match(/^(\d*\.?\d+)([kmb]?)$/);
  return m ? parseFloat(m[1]) * ({ "": 1, k: 1e3, m: 1e6, b: 1e9 } as Record<string, number>)[m[2]] : NaN;
}

// ---- asset icons ----
const COLORS: Record<string, string> = { USDC: "#2775ca", USDT: "#26a17b", WETH: "#627eea", ETH: "#627eea", WBTC: "#f7931a", BTC: "#f7931a", CBBTC: "#f7931a", XAUT: "#c9a227", SPY: "#1f7a4d", QQQ: "#0f6cbd" };
const GLYPH: Record<string, string> = { USDC: "$", USDT: "₮", WETH: "Ξ", ETH: "Ξ", WBTC: "₿", BTC: "₿", CBBTC: "₿", XAUT: "Au", SPY: "S", QQQ: "Q" };
function hashColor(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `#${(h & 0xffffff).toString(16).padStart(6, "0")}`;
}
// Real token logos (public/logos). Bridged tokens (USDC.e, WBTC.e) use the original's mark.
const LOGOS: Record<string, string> = { USDC: "/logos/usdc.png", WETH: "/logos/weth.png", ETH: "/logos/weth.png", WBTC: "/logos/btc.png", BTC: "/logos/btc.png", CBBTC: "/logos/btc.png" };
export function Ic({ s, z = 32 }: { s: string; z?: number }) {
  const k = s.toUpperCase().replace(/\.E$/, "");
  // eslint-disable-next-line @next/next/no-img-element
  if (LOGOS[k]) return <img className="ic" src={LOGOS[k]} alt={s} title={s} width={z} height={z} style={{ width: z, height: z }} />;
  const g = GLYPH[k] ?? (s.replace(/[^A-Za-z0-9]/g, "").slice(0, 2) || "?");
  return (
    <span className="ic" title={s} style={{ width: z, height: z, fontSize: Math.round(z * (g.length > 1 ? 0.36 : 0.46)), background: COLORS[k] ?? hashColor(k) }}>
      {g}
    </span>
  );
}
export function Pair({ a, b, z = 32 }: { a: string; b: string; z?: number }) {
  return (
    <span className="ics">
      <Ic s={a} z={z} />
      <Ic s={b} z={Math.round(z * 0.7)} />
    </span>
  );
}
export function Tk({ s }: { s: string }) {
  return (
    <span className="asset" style={{ gap: 6, display: "inline-flex" }}>
      <Ic s={s} z={18} />
      {s}
    </span>
  );
}

export const CURATOR_NAME = process.env.NEXT_PUBLIC_CURATOR_NAME || "DACM";
const CURATOR_LOGO = CURATOR_NAME.toUpperCase() === "DACM" ? "/logos/dacm.png" : undefined;
/** The curator's name for vaults Spine lists (NEXT_PUBLIC_VAULTS); otherwise the curator's address. */
export function CuratorCell({ z = 24, listed = true, curator }: { z?: number; listed?: boolean; curator?: string }) {
  const label = listed ? CURATOR_NAME : shortAddr(curator);
  return (
    <span className="asset" style={{ gap: 8, display: "inline-flex" }}>
      {listed && CURATOR_LOGO ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="ic" src={CURATOR_LOGO} alt={CURATOR_NAME} width={z} height={z} style={{ width: z, height: z }} />
      ) : (
        <span className="ic" style={{ width: z, height: z, fontSize: Math.round(z * 0.46), background: "#1f2937" }}>{listed ? CURATOR_NAME.slice(0, 1) : "?"}</span>
      )}
      {label}
    </span>
  );
}

// ---- layout pieces ----
export function Stats({ items }: { items: [ReactNode, ReactNode, ReactNode?, string?][] }) {
  return (
    <div className="stats">
      {items.map(([l, v, s, c], i) => (
        <div key={i}>
          <small>{l}</small>
          <b className={c ?? ""}>{v}</b>
          <small style={{ fontWeight: 400 }}>{s ?? ""}</small>
        </div>
      ))}
    </div>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
export function Meter({ f }: { f: number }) {
  return (
    <span className="meter">
      <i style={{ width: `${Math.max(0, Math.min(100, f * 100))}%` }} />
    </span>
  );
}
export function NetBox() {
  return (
    <div className="netbox">
      <NetGlyph />
      <div>
        <span>Network</span>RISE
      </div>
    </div>
  );
}
export function NetGlyph({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.5" opacity=".75" />
      <path d="M5 10.5 8 5l3 5.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity=".75" />
    </svg>
  );
}
export function Box({ l, children }: { l: string; children: ReactNode }) {
  return (
    <div className="box">
      <small>{l}</small>
      {children}
    </div>
  );
}
export function Kv({ k, v }: { k: ReactNode; v: ReactNode }) {
  return (
    <div className="kv">
      <span>{k}</span>
      <span>{v}</span>
    </div>
  );
}
export function Seg<T extends string>({ value, options, onChange, className }: { value: T; options: [T, string][]; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={`seg ${className ?? ""}`}>
      {options.map(([k, l]) => (
        <button key={k} className={value === k ? "on" : ""} onClick={() => onChange(k)}>
          {l}
        </button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {options.map(([k, l]) => (
        <button key={k} role="tab" aria-selected={value === k} className={value === k ? "on" : ""} onClick={() => onChange(k)}>
          {l}
        </button>
      ))}
    </div>
  );
}
