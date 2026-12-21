"use client";
import { useQuery } from "@tanstack/react-query";

/** Reads one of the site's own /api routes. `unavailable` means no database is connected yet. */
export function useApi<T>(path: string | undefined, refetchMs = 30_000) {
  const q = useQuery<{ data?: T; unavailable?: boolean }>({
    queryKey: ["api", path],
    enabled: Boolean(path),
    queryFn: async () => {
      const r = await fetch(path!);
      if (r.status === 503) return { unavailable: true };
      if (!r.ok) throw new Error(`${path}: ${r.status}`);
      return { data: (await r.json()) as T };
    },
    refetchInterval: refetchMs,
    retry: 1,
  });
  return { data: q.data?.data, unavailable: q.data?.unavailable ?? false, loading: q.isLoading, error: q.error };
}

export type ApiEvent = {
  tx: string; log_index: number; block: string; ts: string | null; kind: string;
  account: string | null; caller: string | null; assets: string | null; shares: string | null; args: Record<string, unknown>;
};

/** Reports an error to /api/errors (best effort, never throws). */
export function reportError(kind: string, message: string, extra?: unknown, stack?: string) {
  try {
    const body = JSON.stringify({ kind, message: String(message).slice(0, 2000), url: typeof location !== "undefined" ? location.pathname : undefined, stack, extra });
    if (typeof navigator !== "undefined" && navigator.sendBeacon) navigator.sendBeacon("/api/errors", new Blob([body], { type: "application/json" }));
    else fetch("/api/errors", { method: "POST", body, headers: { "content-type": "application/json" }, keepalive: true }).catch(() => {});
  } catch {
    /* ignore */
  }
}

export const ago = (ts?: string | number | null) => {
  if (!ts) return "—";
  const s = Math.max(0, Math.floor(Date.now() / 1000) - Number(ts));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 30 * 86400) return `${Math.floor(s / 86400)}d ago`;
  return new Date(Number(ts) * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};
