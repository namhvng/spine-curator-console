/* Indexer, API routes, Telegram alerts and error reports against anvil + local Postgres (test/pg-server.mjs).
   Run after e2e.ts and user-setup.ts. Telegram is a local fake on :8099. */
import fs from "node:fs";
import http from "node:http";
import assert from "node:assert/strict";
import { createWalletClient, encodeFunctionData, http as viemHttp, defineChain, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const U = JSON.parse(fs.readFileSync("/tmp/user_addrs.json", "utf8"));
process.env.NEXT_PUBLIC_ADDRESSES = JSON.stringify(U.addresses);
process.env.NEXT_PUBLIC_RISE_RPC = "http://127.0.0.1:8545";
process.env.NEXT_PUBLIC_NO_MULTICALL = "1";
process.env.NEXT_PUBLIC_VAULTS = U.vault;
process.env.DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
process.env.INDEX_START_BLOCK = "0";
process.env.DB_MAX_CONNECTIONS = "1"; // PGlite serves one session; real Postgres uses 3
process.env.TELEGRAM_BOT_TOKEN = "123:test";
process.env.TELEGRAM_API_BASE = "http://127.0.0.1:8099";
process.env.TELEGRAM_ADMIN_CHAT_IDS = "999";
process.env.SITE_URL = "https://spine-curator.vercel.app";

// fake Telegram Bot API
const sent: { chat_id: number | string; text: string }[] = [];
const calls: string[] = [];
const fake = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const method = req.url!.split("/").pop()!;
    calls.push(method);
    const b = body ? JSON.parse(body) : {};
    if (method === "sendMessage") sent.push({ chat_id: b.chat_id, text: b.text });
    const result = method === "getMe" ? { username: "spine_alerts_bot" } : true;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ ok: true, result }));
  });
});

const KEY_BORROWER = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
const borrower = privateKeyToAccount(KEY_BORROWER);
const deployer = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");

async function main() {
  await new Promise<void>((r) => fake.listen(8099, "127.0.0.1", r));
  const { ready, db } = await import("../src/server/db");
  const { ensureFresh, snapshot } = await import("../src/server/indexer");
  const { checkAlerts, linkMessage } = await import("../src/server/alerts");
  const { webhookSecret, ensureWebhook } = await import("../src/server/telegram");
  const vaultsRoute = await import("../src/app/api/vaults/route");
  const marketsRoute = await import("../src/app/api/markets/route");
  const vHist = await import("../src/app/api/vault/[address]/history/route");
  const vAct = await import("../src/app/api/vault/[address]/activity/route");
  const mPos = await import("../src/app/api/market/[id]/positions/route");
  const mAct = await import("../src/app/api/market/[id]/activity/route");
  const link = await import("../src/app/api/alerts/link/route");
  const tgRoute = await import("../src/app/api/telegram/route");
  const errRoute = await import("../src/app/api/errors/route");

  await ready();
  await db()`truncate meta, vaults, markets, events, vault_snapshots, market_snapshots, alert_tokens, alert_subs, alert_state, errors`;

  // ---- index from block 0 ----
  const r1 = (await ensureFresh(0, 60_000)) as any;
  console.log("index:", { cursor: String(r1.cursor), head: String(r1.head), stored: r1.stored, snapshots: r1.snapshots });
  assert.ok(r1.caughtUp, "caught up");
  const vaults = (await (await vaultsRoute.GET()).json()).vaults;
  const markets = (await (await marketsRoute.GET()).json()).markets;
  console.log("vaults:", vaults.length, "markets:", markets.length);
  assert.ok(vaults.some((v: any) => v.address === U.vault.toLowerCase()), "vault discovered");
  assert.ok(markets.some((m: any) => m.id === U.marketE.toLowerCase()) && markets.some((m: any) => m.id === U.marketB.toLowerCase()), "markets discovered");

  // a second snapshot later so the history has two points
  await new Promise((r) => setTimeout(r, 1100));
  await snapshot(true);
  const hist = (await (await vHist.GET(new Request("http://x/api?days=30"), { params: Promise.resolve({ address: U.vault }) })).json()).points;
  console.log("vault history points:", hist.length, hist[0]);
  assert.ok(hist.length >= 2 && Number(hist[0].total_assets) > 0);

  const act = (await (await vAct.GET(new Request("http://x/api?kind=flows"), { params: Promise.resolve({ address: U.vault }) })).json()).events;
  console.log("vault flows:", act.map((e: any) => `${e.kind} ${e.assets} ${e.account?.slice(0, 8)}`));
  assert.ok(act.filter((e: any) => e.kind === "deposit").length >= 3, "deposits indexed");
  const cur = (await (await vAct.GET(new Request("http://x/api?kind=curator"), { params: Promise.resolve({ address: U.vault }) })).json()).events;
  console.log("curator actions:", cur.length, [...new Set(cur.map((e: any) => e.kind))].join(", "));
  assert.ok(cur.some((e: any) => e.kind === "increase_absolute_cap"));

  const pos = await (await mPos.GET(new Request("http://x"), { params: Promise.resolve({ id: U.marketE }) })).json();
  console.log("WETH market borrowers:", pos.borrowers, "suppliers:", pos.suppliers);
  assert.ok(pos.borrowers.some((b: any) => b.account === borrower.address.toLowerCase() && b.hf > 1.5));
  assert.ok(pos.suppliers.some((s: any) => s.isVault));
  const mact = (await (await mAct.GET(new Request(`http://x/api?account=${borrower.address}`), { params: Promise.resolve({ id: U.marketE }) })).json()).events;
  console.log("borrower activity:", mact.map((e: any) => e.kind));

  // ---- Telegram alerts: link wallet, then push the WETH price down ----
  await ensureWebhook();
  assert.ok(calls.includes("setWebhook"), "webhook set");
  const issued = new Date().toISOString();
  const signature = await borrower.signMessage({ message: linkMessage(borrower.address, issued) });
  const lres = await (await link.POST(new Request("http://x", { method: "POST", body: JSON.stringify({ address: borrower.address, issued, signature }) }))).json();
  console.log("link:", lres);
  assert.match(lres.url, /^https:\/\/t\.me\/spine_alerts_bot\?start=[0-9a-f]{32}$/);
  const bad = await link.POST(new Request("http://x", { method: "POST", body: JSON.stringify({ address: deployer.address, issued, signature }) }));
  assert.equal(bad.status, 400, "signature for another wallet is rejected");

  const tg = (text: string, secret = webhookSecret()) => tgRoute.POST(new Request("http://x", { method: "POST", headers: { "x-telegram-bot-api-secret-token": secret }, body: JSON.stringify({ message: { chat: { id: 4242 }, text } }) }));
  assert.equal((await tg("/status", "wrong")).status, 403, "webhook secret enforced");
  await tg(`/start ${lres.url.split("=")[1]}`);
  console.log("bot replied:", sent.at(-1)?.text.split("\n")[0]);
  assert.match(sent.at(-1)!.text, /Alerts on/);
  await tg(`/start ${lres.url.split("=")[1]}`);
  assert.match(sent.at(-1)!.text, /expired or was already used/);

  let a = await checkAlerts();
  assert.equal(a.sent, 0, "healthy: no alert");

  const anvil = defineChain({ id: 4153, name: "l", nativeCurrency: { name: "E", symbol: "E", decimals: 18 }, rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } } });
  const w = createWalletClient({ account: deployer, chain: anvil, transport: viemHttp("http://127.0.0.1:8545") });
  const oracle = (await db()`select oracle from markets where id = ${U.marketE.toLowerCase()}`)[0].oracle as Address;
  const setPrice = (usd: number) => w.sendTransaction({ to: oracle, data: encodeFunctionData({ abi: [{ type: "function", name: "setPrice", inputs: [{ type: "uint256" }], outputs: [], stateMutability: "nonpayable" }], args: [(BigInt(usd) * BigInt(10) ** BigInt(6) * BigInt(10) ** BigInt(36)) / BigInt(10) ** BigInt(18)] }) });
  await setPrice(1800); // HF ≈ 1.03
  a = await checkAlerts();
  console.log("after drop to $1800:", a, "|", sent.at(-1)?.text.split("\n")[0]);
  assert.equal(a.sent, 1);
  assert.match(sent.at(-1)!.text, /close to liquidation/);
  a = await checkAlerts();
  assert.equal(a.sent, 0, "no repeat while unchanged");
  await setPrice(1700); // HF < 1
  a = await checkAlerts();
  console.log("after drop to $1700:", sent.at(-1)?.text.split("\n")[0]);
  assert.match(sent.at(-1)!.text, /Liquidatable/);
  await setPrice(3000);
  a = await checkAlerts();
  console.log("after recovery:", sent.at(-1)?.text.split("\n")[0]);
  assert.match(sent.at(-1)!.text, /Back to a safe/);
  await tg("/threshold 1.5");
  assert.match(sent.at(-1)!.text, /1\.5/);
  await tg("/status");
  console.log("status reply:", sent.at(-1)?.text.replace(/\n/g, " | ").slice(0, 160));
  await tg("/stop");
  assert.match(sent.at(-1)!.text, /stopped/);

  // ---- error reports ----
  const before = sent.length;
  await errRoute.POST(new Request("http://x", { method: "POST", body: JSON.stringify({ kind: "window_error", message: "TypeError: x is undefined", url: "/vault/0xabc" }) }));
  await errRoute.POST(new Request("http://x", { method: "POST", body: JSON.stringify({ kind: "window_error", message: "TypeError: x is undefined", url: "/vault/0xabc" }) }));
  await errRoute.POST(new Request("http://x", { method: "POST", body: JSON.stringify({ kind: "tx_revert", message: "ZeroAbsoluteCap" }) }));
  const admin = sent.slice(before).filter((s) => String(s.chat_id) === "999");
  console.log("admin notified:", admin.length, admin[0]?.text.split("\n")[0]);
  assert.equal(admin.length, 1, "one notification for the repeated error, none for a revert");
  const n = (await db()`select count(*)::int as n from errors`)[0].n;
  assert.equal(n, 3);
  sent.length = 0;
  const tgAdmin = (text: string) => tgRoute.POST(new Request("http://x", { method: "POST", headers: { "x-telegram-bot-api-secret-token": webhookSecret() }, body: JSON.stringify({ message: { chat: { id: 999 }, text } }) }));
  await tgAdmin("/errors");
  console.log("/errors:", sent.at(-1)?.text.replace(/\n/g, " | ").slice(0, 200));

  console.log("INDEXER + ALERTS + ERRORS OK");
  fake.close();
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
