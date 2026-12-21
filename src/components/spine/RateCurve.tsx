"use client";
import { useEffect, useRef, useState } from "react";
import { curveApr } from "@/lib/demo";
import { pct } from "./kit";

const niceMax = (v: number) => {
  if (!(v > 0)) return 0.01;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((x) => x >= v) ?? 10 * p;
};

/** Borrow and supply APY against utilization for Morpho's AdaptiveCurveIrm (target 90%, 4× steepness). */
export function RateCurve({ rateAtTarget, utilization, fee }: { rateAtTarget: number; utilization: number; fee: number }) {
  const ref = useRef<SVGSVGElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const h = 220;
  const L = 4, R = w - 58, T = 10, B = h - 24;
  const ap = (u: number) => Math.expm1(curveApr(u, rateAtTarget));
  const sp = (u: number) => ap(u) * u * (1 - fee);
  const hi = niceMax(ap(1) * 1.05);
  const x = (u: number) => L + u * (R - L);
  const y = (v: number) => B - (v / hi) * (B - T);
  let db = "", ds = "";
  for (let i = 0; i <= 100; i++) {
    const u = i / 100;
    db += `${i ? "L" : "M"}${x(u).toFixed(1)} ${y(ap(u)).toFixed(1)}`;
    ds += `${i ? "L" : "M"}${x(u).toFixed(1)} ${y(sp(u)).toFixed(1)}`;
  }
  const u = Math.min(1, Math.max(0, utilization));
  const right = x(u) > (R - L) * 0.6;
  return (
    <svg ref={ref} role="img" aria-label="Rate curve: borrow and supply APY against utilization">
      {w > 0 && rateAtTarget > 0 && (
        <>
          {[0, 1, 2, 3].map((i) => {
            const v = (hi * i) / 3, yy = y(v);
            return (
              <g key={i}>
                <line x1={L} x2={R} y1={yy} y2={yy} stroke="var(--line2)" strokeDasharray="3 4" />
                <text x={w - 2} y={yy + 4} textAnchor="end">{pct(v)}</text>
              </g>
            );
          })}
          {[0, 0.25, 0.5, 0.75, 1].map((t) => (
            <text key={t} x={x(t)} y={h - 4} textAnchor={t === 0 ? "start" : t === 1 ? "end" : "middle"}>{t * 100}%</text>
          ))}
          <line x1={x(0.9)} x2={x(0.9)} y1={T} y2={B} stroke="var(--mute)" strokeDasharray="4 4" />
          <text x={x(0.9) - 6} y={T + 12} textAnchor="end">target 90%</text>
          <path d={ds} fill="none" stroke="var(--green)" strokeWidth="2" />
          <path d={db} fill="none" stroke="#6e56cf" strokeWidth="2" />
          <line x1={x(u)} x2={x(u)} y1={T} y2={B} stroke="#6e56cf" strokeOpacity=".35" />
          <circle cx={x(u)} cy={y(ap(u))} r="4" fill="#6e56cf" />
          <circle cx={x(u)} cy={y(sp(u))} r="4" fill="var(--green)" />
          <text x={x(u) + (right ? -8 : 8)} y={y(ap(u)) - 8} textAnchor={right ? "end" : "start"}>
            Now {pct(u, 1)} · borrow {pct(ap(u))}
          </text>
        </>
      )}
    </svg>
  );
}
