// Usage: KEY_FILE=... STATE_FILE=... CAP=1000000 npx tsx scripts/set-caps.ts
// Raises (or lowers) the adapter, WETH collateral and USDC.e/WETH 86% market caps of DACM USDC Prime.
import fs from "node:fs";
import { createPublicClient, createWalletClient, http, parseUnits, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { chain, ADDR } from "../src/lib/config";
import * as L from "../src/lib/actions";
import * as ids from "../src/lib/ids";
import { readMany } from "../src/lib/reader";
import { morphoAbi } from "../src/lib/abis/morphoAbi";
import { vaultV2Abi } from "../src/lib/abis/vaultV2Abi";

const acct = privateKeyToAccount(fs.readFileSync(process.env.KEY_FILE!, "utf8").trim() as Hex);
const pub = createPublicClient({ chain, transport: http() });
const wal = createWalletClient({ chain, account: acct, transport: http() });
const state = JSON.parse(fs.readFileSync(process.env.STATE_FILE!, "utf8"));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const vault = state.vault as Address, adapter = state.adapter as Address;
  const cap = parseUnits(process.env.CAP || "1000000", 6);
  const [p] = await readMany(pub as never, [{ address: ADDR.morpho, abi: morphoAbi, functionName: "idToMarketParams", args: [state.market] }]);
  const mp = { loanToken: p[0], collateralToken: p[1], oracle: p[2], irm: p[3], lltv: p[4] } as ids.MarketParams;
  const idDatas: [string, Hex][] = [["adapter", ids.adapterIdData(adapter)], ["WETH collateral", ids.collateralIdData(mp.collateralToken)], ["USDC.e/WETH 86% market", ids.marketIdData(adapter, mp)]];
  const calls: Hex[] = [];
  for (const [name, idData] of idDatas) {
    const cur = (await pub.readContract({ address: vault, abi: vaultV2Abi, functionName: "absoluteCap", args: [ids.capId(idData)] })) as bigint;
    console.log(`${name}: ${cur} -> ${cap}`);
    if (cap > cur) { const inner = L.encVault("increaseAbsoluteCap", [idData, cap]); calls.push(L.encVault("submit", [inner]), inner); }
    else if (cap < cur) calls.push(L.encVault("decreaseAbsoluteCap", [idData, cap]));
  }
  if (!calls.length) return console.log("nothing to change");
  const data = L.encVault("multicall", [calls]);
  for (let i = 0; ; i++) { try { await pub.call({ account: acct.address, to: vault, data }); break; } catch (e) { if (i >= 5) throw e; await sleep(3000); } }
  const hash = await wal.sendTransaction({ to: vault, data, chain, account: acct });
  const r = await pub.waitForTransactionReceipt({ hash });
  console.log(r.status === "success" ? `✓ caps set  ${hash}` : `REVERTED ${hash}`);
  await sleep(3000);
  for (const [name, idData] of idDatas) console.log(name, "now", String(await pub.readContract({ address: vault, abi: vaultV2Abi, functionName: "absoluteCap", args: [ids.capId(idData)] })));
}
main().catch((e) => { console.error("FAILED:", e.shortMessage ?? e.message); process.exit(1); });
