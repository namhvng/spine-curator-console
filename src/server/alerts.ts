import { randomBytes } from "node:crypto";
import type { Address, Hex } from "viem";
import { formatUnits, verifyMessage } from "viem";
import { readBorrowPosition, readMarketDetail, type MarketDetail } from "@/lib/user";
import { db, nowSec } from "./db";
import { serverClient } from "./chain";
import { botUsername, esc, send, siteUrl } from "./telegram";

const WAD = BigInt(10) ** BigInt(18);
const ORACLE = BigInt(10) ** BigInt(36);
const REMIND_EVERY = 12 * 3600;

export type Health = { market: MarketDetail; collateral: bigint; debt: bigint; hf: number };

/** Live health of every market position the address has opened (from indexed collateral/borrow events). */
export async function healthOf(address: string, cache = new Map<string, MarketDetail | undefined>()): Promise<Health[]> {
  const rows = await db()`select distinct market from events where account = ${address.toLowerCase()} and kind in ('supply_collateral','borrow')`;
  const out: Health[] = [];
  for (const r of rows) {
    const id = r.market as Hex;
    if (!cache.has(id)) cache.set(id, await readMarketDetail(serverClient(), id).catch(() => undefined));
    const m = cache.get(id);
    if (!m) continue;
    const p = await readBorrowPosition(serverClient(), m, address as Address);
    if (p.collateral === BigInt(0) && p.borrowAssets === BigInt(0)) continue;
    const maxDebt = m.oraclePrice ? (((p.collateral * m.oraclePrice) / ORACLE) * m.params.lltv) / WAD : BigInt(0);
    const hf = p.borrowAssets > BigInt(0) ? Number(maxDebt) / Number(p.borrowAssets) : Infinity;
    out.push({ market: m, collateral: p.collateral, debt: p.borrowAssets, hf });
  }
  return out;
}

const levelOf = (hf: number, threshold: number) => (hf < 1 ? "liq" : hf < threshold ? "warn" : "ok");
const rank = { ok: 0, warn: 1, liq: 2 } as const;
const fmt = (v: bigint, d: number) => Number(formatUnits(v, d)).toLocaleString("en-US", { maximumFractionDigits: 4 });
const hfTxt = (h: number) => (h === Infinity ? "∞" : h.toFixed(2));

export function describe(h: Health) {
  const m = h.market;
  const link = siteUrl() ? `\n${siteUrl()}/market/${m.id}` : "";
  return `<b>${esc(m.collateral.symbol)} / ${esc(m.loan.symbol)}</b> · health ${hfTxt(h.hf)}\nCollateral ${fmt(h.collateral, m.collateral.decimals)} ${esc(m.collateral.symbol)} · debt ${fmt(h.debt, m.loan.decimals)} ${esc(m.loan.symbol)}${link}`;
}

/** Checks every subscription and messages the ones whose positions got riskier (or recovered). */
export async function checkAlerts() {
  const sql = db();
  const subs = await sql`select id, address, chat_id, threshold from alert_subs`;
  const cache = new Map<string, MarketDetail | undefined>();
  const byAddr = new Map<string, Health[]>();
  let sent = 0;
  for (const s of subs) {
    if (!byAddr.has(s.address)) byAddr.set(s.address, await healthOf(s.address, cache).catch(() => []));
    for (const h of byAddr.get(s.address)!) {
      const level = levelOf(h.hf, s.threshold);
      const prev = (await sql`select level, last_sent from alert_state where sub_id = ${s.id} and market = ${h.market.id.toLowerCase()}`)[0];
      const prevLevel = (prev?.level ?? "ok") as keyof typeof rank;
      const now = nowSec();
      let text: string | undefined;
      if (rank[level] > rank[prevLevel]) text = level === "liq" ? `🔴 <b>Liquidatable now.</b> Health factor is below 1.\n${describe(h)}` : `🟠 <b>Getting close to liquidation.</b> Health factor ${hfTxt(h.hf)} is under your alert level ${s.threshold}.\n${describe(h)}`;
      else if (level !== "ok" && now - Number(prev?.last_sent ?? 0) > REMIND_EVERY) text = `Reminder: this position is still at risk.\n${describe(h)}`;
      else if (level === "ok" && prevLevel !== "ok") text = `🟢 Back to a safe health factor.\n${describe(h)}`;
      if (text) {
        try {
          await send(Number(s.chat_id), text);
          sent++;
        } catch {
          /* blocked bot or bad chat; keep state so we retry next run */
          continue;
        }
      }
      await sql`insert into alert_state (sub_id, market, level, last_sent) values (${s.id}, ${h.market.id.toLowerCase()}, ${level}, ${text ? now : Number(prev?.last_sent ?? 0)})
        on conflict (sub_id, market) do update set level = excluded.level, last_sent = excluded.last_sent`;
    }
  }
  return { subscriptions: subs.length, sent };
}

export const linkMessage = (address: string, issued: string) => `Spine liquidation alerts\nWallet: ${address.toLowerCase()}\nIssued: ${issued}`;

/** Verifies the wallet signature and returns a one-time Telegram deep link that ties the chat to the wallet. */
export async function createLink(address: Address, issued: string, signature: Hex) {
  const age = Date.now() - Date.parse(issued);
  if (!(age >= -60_000 && age < 10 * 60_000)) throw new Error("Signature expired, sign again");
  const ok = await verifyMessage({ address, message: linkMessage(address, issued), signature }).catch(() => false);
  if (!ok) throw new Error("Signature does not match the wallet");
  const bot = await botUsername();
  if (!bot) throw new Error("Telegram alerts are not set up yet");
  const token = randomBytes(16).toString("hex");
  await db()`insert into alert_tokens (token, address, created) values (${token}, ${address.toLowerCase()}, ${nowSec()})`;
  return { url: `https://t.me/${bot}?start=${token}`, bot };
}
