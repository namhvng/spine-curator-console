"use client";
import { useEffect, useId, useRef, useState } from "react";

const niceMax = (x: number) => {
  if (!(x > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  const n = x / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
};
const when = (t: number, span: number) => {
  const d = new Date(t * 1000);
  return span > 2 * 86400 ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
};

/** SpineSim's line chart: dashed grid, right-hand axis labels, violet line with a soft fill. */
export function LineChart({ points, format, zero, empty }: { points: { t: number; v: number }[]; format: (v: number) => string; zero?: boolean; empty?: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const [w, setW] = useState(0);
  const gid = useId().replace(/:/g, "");
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const h = 220;
  const pts = points.filter((p) => Number.isFinite(p.v));
  if (!w || pts.length < 2)
    return (
      <svg ref={ref} role="img" aria-label="History chart">
        {w > 0 && <text x={w / 2} y={h / 2} textAnchor="middle">{empty ?? "History builds up as the indexer records snapshots"}</text>}
      </svg>
    );
  const ys = pts.map((p) => p.v);
  let lo = zero ? 0 : Math.min(...ys);
  let hi = Math.max(...ys);
  if (zero) hi = niceMax(hi * 1.15);
  else {
    if (hi - lo < 1e-12) {
      const e = Math.abs(hi) * 0.002 + 1e-9;
      hi += e;
      lo -= e;
    }
    const pd = (hi - lo) * 0.2;
    hi += pd;
    lo -= pd;
  }
  const L = 4, R = w - 58, T = 10, B = h - 24;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const x = (t: number) => L + ((t - t0) / (t1 - t0 || 1)) * (R - L);
  const y = (v: number) => B - ((v - lo) / (hi - lo || 1)) * (B - T);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join("");
  const n = t1 - t0 < 3 * 3600 ? 2 : Math.max(2, Math.min(8, Math.floor((R - L) / 80)));
  return (
    <svg ref={ref} role="img" aria-label="History chart">
      <defs>
        <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#6e56cf" stopOpacity=".14" />
          <stop offset="1" stopColor="#6e56cf" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 1, 2, 3].map((i) => {
        const v = lo + ((hi - lo) * i) / 3, yy = y(v);
        return (
          <g key={`y${i}`}>
            <line x1={L} x2={R} y1={yy} y2={yy} stroke="var(--line2)" strokeDasharray="3 4" />
            <text x={w - 2} y={yy + 4} textAnchor="end">{format(v)}</text>
          </g>
        );
      })}
      {Array.from({ length: n + 1 }, (_, i) => {
        const t = t0 + ((t1 - t0) * i) / n, xx = x(t);
        return (
          <g key={`x${i}`}>
            <line x1={xx} x2={xx} y1={T} y2={B} stroke="var(--line)" strokeDasharray="3 4" />
            <text x={xx} y={h - 4} textAnchor={i === 0 ? "start" : i === n ? "end" : "middle"}>{when(t, t1 - t0)}</text>
          </g>
        );
      })}
      <path d={`${d}L${R} ${B}L${L} ${B}Z`} fill={`url(#${gid})`} />
      <path d={d} fill="none" stroke="#6e56cf" strokeWidth="2" />
      <circle cx={x(t1)} cy={y(ys[ys.length - 1])} r="3.5" fill="#6e56cf" />
    </svg>
  );
}
