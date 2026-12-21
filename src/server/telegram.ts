import { createHash } from "node:crypto";
import { getMeta, setMeta } from "./db";

// Telegram Bot API. TELEGRAM_BOT_TOKEN comes from @BotFather; TELEGRAM_API_BASE exists for tests.
const token = () => process.env.TELEGRAM_BOT_TOKEN;
const base = () => process.env.TELEGRAM_API_BASE || "https://api.telegram.org";
export const hasBot = () => Boolean(token());

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function tg(method: string, body: Record<string, unknown>): Promise<any> {
  if (!token()) throw new Error("TELEGRAM_BOT_TOKEN is not set");
  const r = await fetch(`${base()}/bot${token()}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(`Telegram ${method}: ${j.description ?? r.status}`);
  return j.result;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export const send = (chatId: number | string, text: string) => tg("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true });

/** The secret Telegram echoes on every webhook call, derived from the bot token so there's nothing extra to configure. */
export const webhookSecret = () => createHash("sha256").update(`spine-webhook:${token() ?? ""}`).digest("hex").slice(0, 48);

export async function botUsername(): Promise<string | undefined> {
  if (!hasBot()) return undefined;
  const cached = await getMeta("tg_username");
  if (cached) return cached;
  const me = await tg("getMe", {});
  await setMeta("tg_username", me.username);
  return me.username;
}

export function siteUrl(): string | undefined {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, "");
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return prod ? `https://${prod}` : undefined;
}

/** Points the bot at /api/telegram once per site URL. */
export async function ensureWebhook() {
  const site = siteUrl();
  if (!hasBot() || !site) return;
  const url = `${site}/api/telegram`;
  const key = createHash("sha256").update(url + webhookSecret()).digest("hex");
  if ((await getMeta("tg_webhook")) === key) return;
  await tg("setWebhook", { url, secret_token: webhookSecret(), allowed_updates: ["message"] });
  await tg("setMyCommands", {
    commands: [
      { command: "status", description: "Health of your positions" },
      { command: "threshold", description: "Alert below this health factor, e.g. /threshold 1.2" },
      { command: "stop", description: "Stop all alerts" },
    ],
  });
  await setMeta("tg_webhook", key);
}

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
