import { createHash } from "node:crypto";
import { db, hasDb, nowSec, ready } from "./db";
import { esc, hasBot, send } from "./telegram";

// Error monitoring: every report is stored; admins (TELEGRAM_ADMIN_CHAT_IDS) get a Telegram
// message the first time an error is seen in an hour, so a bug doesn't flood the chat.
const admins = () => (process.env.TELEGRAM_ADMIN_CHAT_IDS ?? "").split(/[\s,]+/).filter(Boolean);

export type ErrorReport = { source: "client" | "server"; kind: string; message: string; url?: string; detail?: unknown };

export async function recordError(e: ErrorReport) {
  const message = (e.message || "Unknown error").slice(0, 2000);
  const fingerprint = createHash("sha256").update(`${e.source}|${e.kind}|${message.replace(/0x[0-9a-fA-F]{8,}/g, "0x…").replace(/\d+/g, "#")}`).digest("hex").slice(0, 24);
  console.error(`[${e.source}:${e.kind}] ${message}`);
  if (!hasDb()) return;
  try {
    await ready();
    const sql = db();
    const now = nowSec();
    const seen = await sql`select 1 from errors where fingerprint = ${fingerprint} and ts > ${now - 3600} limit 1`;
    const recent = await sql`select count(*)::int as n from errors where ts > ${now - 3600}`;
    if (recent[0].n > 500) return; // hard cap per hour
    await sql`insert into errors (ts, source, kind, message, fingerprint, url, detail) values (${now}, ${e.source}, ${e.kind}, ${message}, ${fingerprint}, ${e.url ?? null}, ${sql.json((e.detail ?? null) as never)})`;
    if (seen.length === 0 && hasBot() && e.kind !== "tx_revert") {
      const text = `⚠️ <b>${esc(e.source)} error</b> (${esc(e.kind)})\n${esc(message.slice(0, 600))}${e.url ? `\n${esc(e.url)}` : ""}`;
      await Promise.all(admins().map((id) => send(id, text).catch(() => {})));
    }
  } catch (err) {
    console.error("recordError failed", err);
  }
}

export async function recentErrors(limit = 10) {
  return db()`select max(ts) as ts, source, kind, min(message) as message, count(*)::int as n from errors
    group by fingerprint, source, kind order by max(ts) desc limit ${limit}`;
}

/** Wraps a route handler so unexpected server errors get recorded and return a JSON 500. */
export function guarded<A extends unknown[]>(name: string, fn: (...a: A) => Promise<Response>) {
  return async (...a: A): Promise<Response> => {
    try {
      return await fn(...a);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes("No database configured")) return Response.json({ error: "no_database" }, { status: 503 });
      await recordError({ source: "server", kind: name, message: msg, detail: { stack: e instanceof Error ? e.stack?.slice(0, 2000) : undefined } });
      return Response.json({ error: "server_error" }, { status: 500 });
    }
  };
}
