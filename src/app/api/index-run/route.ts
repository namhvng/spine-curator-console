import { handleSchedule } from "@vercel/schedules";
import { metric } from "@vercel/functions";
import { hasDb } from "@/server/db";
import { ensureFresh } from "@/server/indexer";
import { checkAlerts } from "@/server/alerts";
import { ensureWebhook, hasBot } from "@/server/telegram";
import { recordError } from "@/server/errors";

export const maxDuration = 300;

/** Private scheduled job (vercel.json "index"): index new events, snapshot state, send alerts. */
export const POST = handleSchedule(async () => {
  if (!hasDb()) return;
  const t0 = Date.now();
  try {
    const r = await ensureFresh(0, 240_000);
    console.log("index run", JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
    if (hasBot()) {
      await ensureWebhook();
      console.log("alerts", JSON.stringify(await checkAlerts()));
    }
    metric("indexer.run_ms", Date.now() - t0, { outcome: "ok" });
  } catch (e) {
    metric("indexer.run_ms", Date.now() - t0, { outcome: "error" });
    await recordError({ source: "server", kind: "scheduled_index", message: e instanceof Error ? e.message : String(e) });
    throw e;
  }
});
