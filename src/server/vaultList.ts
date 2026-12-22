import { toEventSelector, getAddress, type Address } from "viem";
import { ADDR, EXPLORER } from "@/lib/config";
import { CONFIG_VAULTS } from "@/lib/listing";
import { db, hasDb, ready } from "./db";

const CREATE_VAULT = toEventSelector("CreateVaultV2(address,address,bytes32,address)");
let cache: { at: number; list: Address[] } | undefined;

/** Vaults made by the RISE VaultV2Factory, from the explorer (complete) and the indexer (may lag). */
async function fromExplorer(): Promise<Address[]> {
  const out: Address[] = [];
  let from = 0;
  for (let page = 0; page < 10; page++) {
    const url = `${EXPLORER}/api?module=logs&action=getLogs&address=${ADDR.vaultV2Factory}&topic0=${CREATE_VAULT}&fromBlock=${from}&toBlock=latest`;
    const r = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`explorer ${r.status}`);
    const j = (await r.json()) as { result?: { topics: string[]; blockNumber: string }[] };
    const rows = Array.isArray(j.result) ? j.result : [];
    for (const l of rows) if (l.topics?.[3]) out.push(getAddress(`0x${l.topics[3].slice(26)}`));
    if (rows.length < 1000) break;
    from = Number(BigInt(rows[rows.length - 1].blockNumber)) + 1;
  }
  return out;
}

export async function allVaults(): Promise<Address[]> {
  if (cache && Date.now() - cache.at < 120_000) return cache.list;
  const found = new Map<string, Address>();
  const add = (a: string) => found.set(a.toLowerCase(), getAddress(a));
  CONFIG_VAULTS.forEach(add);
  const [ex, idx] = await Promise.allSettled([
    fromExplorer(),
    (async () => {
      if (!hasDb()) return [] as string[];
      await ready();
      return (await db()`select address from vaults`).map((r) => r.address as string);
    })(),
  ]);
  if (ex.status === "fulfilled") ex.value.forEach(add);
  if (idx.status === "fulfilled") idx.value.forEach(add);
  const list = [...found.values()];
  if (ex.status === "fulfilled") cache = { at: Date.now(), list };
  return list;
}
