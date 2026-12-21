import { isAddress, isHex } from "viem";
import { hasDb, ready } from "@/server/db";
import { createLink } from "@/server/alerts";
import { noDb } from "@/server/http";

/** Wallet-signed request for a Telegram deep link that subscribes the chat to this wallet's positions. */
export async function POST(req: Request) {
  if (!hasDb()) return noDb();
  const b = await req.json().catch(() => null);
  if (!b || !isAddress(b.address) || !isHex(b.signature) || typeof b.issued !== "string") return Response.json({ error: "bad_request" }, { status: 400 });
  await ready();
  try {
    return Response.json(await createLink(b.address, b.issued, b.signature));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
