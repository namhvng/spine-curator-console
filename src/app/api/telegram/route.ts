import { db, hasDb, nowSec, ready } from "@/server/db";
import { describe, healthOf } from "@/server/alerts";
import { recentErrors, recordError } from "@/server/errors";
import { esc, send, webhookSecret } from "@/server/telegram";

export const maxDuration = 60;

const admins = () => (process.env.TELEGRAM_ADMIN_CHAT_IDS ?? "").split(/[\s,]+/).filter(Boolean);
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Telegram bot webhook: /start <token>, /status, /threshold, /stop, plus /whoami and /errors for admins. */
export async function POST(req: Request) {
  if (req.headers.get("x-telegram-bot-api-secret-token") !== webhookSecret()) return new Response("forbidden", { status: 403 });
  const update: any = await req.json().catch(() => null);
  const msg = update?.message;
  const chatId: number | undefined = msg?.chat?.id;
  const text: string = (msg?.text ?? "").trim();
  if (!chatId || !text.startsWith("/")) return Response.json({ ok: true });
  if (!hasDb()) {
    await send(chatId, "Alerts are not available yet.").catch(() => {});
    return Response.json({ ok: true });
  }
  try {
    await ready();
    const sql = db();
    const [cmd, ...rest] = text.split(/\s+/);
    const command = cmd.split("@")[0].toLowerCase();
    const arg = rest.join(" ");

    if (command === "/start") {
      if (!arg) {
        await send(chatId, "Hi! Open a market on the Spine site and press <b>Get Telegram alerts</b> to link your wallet. I'll message you when a position gets close to liquidation.");
      } else {
        const t = (await sql`update alert_tokens set used = true where token = ${arg} and used = false and created > ${nowSec() - 3600} returning address`)[0];
        if (!t) await send(chatId, "That link has expired or was already used. Make a new one on the Spine site.");
        else {
          await sql`insert into alert_subs (address, chat_id, created) values (${t.address}, ${chatId}, ${nowSec()}) on conflict (address, chat_id) do nothing`;
          const h = await healthOf(t.address).catch(() => []);
          await send(chatId, `✅ Alerts on for <code>${short(t.address)}</code>. I'll warn you below health factor 1.10 (change it with /threshold 1.2).` + (h.length ? `\n\n${h.map(describe).join("\n\n")}` : "\n\nNo open borrow positions yet."));
        }
      }
    } else if (command === "/status") {
      const subs = await sql`select address, threshold from alert_subs where chat_id = ${chatId}`;
      if (!subs.length) await send(chatId, "No wallet linked. Use <b>Get Telegram alerts</b> on the Spine site.");
      for (const s of subs) {
        const h = await healthOf(s.address).catch(() => []);
        await send(chatId, `<code>${short(s.address)}</code> · alert below ${s.threshold}\n\n${h.length ? h.map(describe).join("\n\n") : "No open borrow positions."}`);
      }
    } else if (command === "/threshold") {
      const v = Number(arg);
      if (!(v > 1 && v <= 3)) await send(chatId, "Send a health factor between 1 and 3, e.g. /threshold 1.2");
      else {
        const r = await sql`update alert_subs set threshold = ${v} where chat_id = ${chatId} returning id`;
        await send(chatId, r.length ? `Alert level set to ${v}.` : "No wallet linked yet.");
      }
    } else if (command === "/stop") {
      const r = await sql`delete from alert_subs where chat_id = ${chatId} returning address`;
      await send(chatId, r.length ? `Alerts stopped for ${r.map((x) => `<code>${short(x.address)}</code>`).join(", ")}.` : "Nothing to stop.");
    } else if (command === "/whoami") {
      await send(chatId, `This chat's id is <code>${chatId}</code>. Add it to TELEGRAM_ADMIN_CHAT_IDS to receive error reports.`);
    } else if (command === "/errors" && admins().includes(String(chatId))) {
      const rows = await recentErrors(10);
      await send(chatId, rows.length ? rows.map((r: any) => `${new Date(Number(r.ts) * 1000).toISOString().slice(5, 16)} · ${esc(r.source)}/${esc(r.kind)} ×${r.n}\n${esc(String(r.message).slice(0, 200))}`).join("\n\n") : "No errors recorded.");
    }
  } catch (e) {
    await recordError({ source: "server", kind: "telegram", message: e instanceof Error ? e.message : String(e) });
  }
  return Response.json({ ok: true });
}
/* eslint-enable @typescript-eslint/no-explicit-any */
