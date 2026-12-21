import { waitUntil } from "@vercel/functions";
import { hasDb } from "./db";
import { ensureFresh } from "./indexer";
import { recordError } from "./errors";

/** Starts a catch-up in the background after the response is sent, if the index is over a minute old. */
export function refreshInBackground() {
  if (!hasDb()) return;
  waitUntil(ensureFresh(60, 25_000).catch((e) => recordError({ source: "server", kind: "indexer", message: e instanceof Error ? e.message : String(e) })));
}

export const json = (data: unknown, maxAge = 15) =>
  new Response(JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v)), {
    headers: { "content-type": "application/json", "cache-control": `public, s-maxage=${maxAge}, stale-while-revalidate=60` },
  });

export const noDb = () => Response.json({ error: "no_database" }, { status: 503 });
export const isAddr = (s: string) => /^0x[0-9a-fA-F]{40}$/.test(s);
export const isId = (s: string) => /^0x[0-9a-fA-F]{64}$/.test(s);
export const rangeStart = (url: URL) => {
  const days = Math.min(365, Math.max(1, Number(url.searchParams.get("days") ?? 30)));
  return Math.floor(Date.now() / 1000) - days * 86400;
};
