import { isAddress } from "viem";
import { db, hasDb, ready } from "@/server/db";
import { hasBot } from "@/server/telegram";

/** Whether alerts are available, and whether this wallet already has a Telegram chat subscribed. */
export async function GET(req: Request) {
  const address = new URL(req.url).searchParams.get("address") ?? "";
  if (!hasDb() || !hasBot()) return Response.json({ available: false, subscribed: 0 });
  if (!isAddress(address)) return Response.json({ available: true, subscribed: 0 });
  await ready();
  const r = await db()`select count(*)::int as n from alert_subs where address = ${address.toLowerCase()}`;
  return Response.json({ available: true, subscribed: r[0].n });
}
