import { recordError } from "@/server/errors";

/** Error reports from the browser (crashes, unhandled rejections, failed transactions). */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body.message !== "string") return Response.json({ ok: false }, { status: 400 });
  const kind = typeof body.kind === "string" ? body.kind.slice(0, 40) : "client";
  await recordError({ source: "client", kind, message: body.message, url: typeof body.url === "string" ? body.url.slice(0, 300) : undefined, detail: { stack: String(body.stack ?? "").slice(0, 2000), ua: req.headers.get("user-agent")?.slice(0, 200), extra: body.extra ?? null } });
  return Response.json({ ok: true });
}
