// Usage: KEY_FILE=... STATE_FILE=... npx tsx scripts/use-market.ts
// Creates USDC.e/WETH 86% with Morpho's AdaptiveCurveIrm and a working oracle, moves DACM USDC Prime onto it
// (caps + liquidity market), zeroes the caps on the unusable market, then makes the dead deposit.
import fs from "node:fs";
import { createPublicClient, createWalletClient, http, parseAbi, parseUnits, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { chain, ADDR, DEAD } from "../src/lib/config";
import * as L from "../src/lib/actions";
import * as ids from "../src/lib/ids";
import { readVault, readMany } from "../src/lib/reader";
import { morphoAbi } from "../src/lib/abis/morphoAbi";

const USDC = "0xe436820ba0C69702c1d3E601d421c0eF38262739" as Address;
const WETH = "0x4200000000000000000000000000000000000006" as Address;
const ORACLE = "0x6Ca348aF585eb3A066Bed1AA30B18940EDCE24CB" as Address; // the WETH/USDC.e oracle of the working 77% market
const BAD = "0x001b593f1a54d39a7350459f4ac97bf08518c82467d2d9dc149852eb2e94883e" as Hex; // 86% market with no IRM
const acct = privateKeyToAccount(fs.readFileSync(process.env.KEY_FILE!, "utf8").trim() as Hex);
const pub = createPublicClient({ chain, transport: http() });
const wal = createWalletClient({ chain, account: acct, transport: http() });
const stateFile = process.env.STATE_FILE || "state.json";
const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 1));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function send(label: string, to: Address, data: Hex) {
  for (let i = 0; ; i++) {
    try { await pub.call({ account: acct.address, to, data }); break; } catch (e) { if (i >= 9) throw e; await sleep(3000); }
  }
  const hash = await wal.sendTransaction({ to, data, chain, account: acct });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${label} reverted ${hash}`);
  console.log(`✓ ${label}  ${hash}`);
  await sleep(4000);
}

async function main() {
  const vault = state.vault as Address, adapter = state.adapter as Address, me = acct.address;
  const price = await pub.readContract({ address: ORACLE, abi: parseAbi(["function price() view returns (uint256)"]), functionName: "price" });
  console.log("oracle WETH =", (Number(price) / 1e36 * 1e12).toFixed(2), "USDC.e");
  const mp = { loanToken: USDC, collateralToken: WETH, oracle: ORACLE, irm: ADDR.adaptiveCurveIrm, lltv: parseUnits("0.86", 18) };
  const id = ids.morphoMarketId(mp);
  const [existing] = await readMany(pub as never, [{ address: ADDR.morpho, abi: morphoAbi, functionName: "idToMarketParams", args: [id] }]);
  if (!existing || existing[0] === "0x0000000000000000000000000000000000000000") await send("Create USDC.e/WETH 86% market", ADDR.morpho, L.encMorpho("createMarket", [mp]));
  state.market = id; save();
  console.log("market", id);

  const [bp] = await readMany(pub as never, [{ address: ADDR.morpho, abi: morphoAbi, functionName: "idToMarketParams", args: [BAD] }]);
  const bad = { loanToken: bp[0], collateralToken: bp[1], oracle: bp[2], irm: bp[3], lltv: bp[4] } as ids.MarketParams;
  if (!state.moved) {
    const now = (inner: Hex) => [L.encVault("submit", [inner]), inner];
    const cap = parseUnits("10000", 6), one = parseUnits("1", 18);
    await send("Curator: caps on new market, zero caps on the unusable one", vault, L.encVault("multicall", [[
      ...now(L.encVault("increaseAbsoluteCap", [ids.marketIdData(adapter, mp), cap])),
      ...now(L.encVault("increaseRelativeCap", [ids.marketIdData(adapter, mp), one])),
      L.encVault("decreaseAbsoluteCap", [ids.marketIdData(adapter, bad), BigInt(0)]),
      L.encVault("decreaseRelativeCap", [ids.marketIdData(adapter, bad), BigInt(0)]),
    ]]));
    await send("Allocator: liquidity market = USDC.e/WETH 86%", vault, L.encVault("setLiquidityAdapterAndData", [adapter, ids.marketData(mp)]));
    state.moved = true; save();
  }
  if (!state.dead) {
    await send("Dead deposit (1e12 shares to 0x…dEaD)", vault, L.encVault("mint", [BigInt(10) ** BigInt(12), DEAD]));
    state.dead = true; save();
  }
  const s = await readVault(pub as never, vault, undefined, undefined, { history: false });
  console.log(JSON.stringify({
    name: s.name, symbol: s.symbol, asset: s.asset.symbol, owner: s.owner, curator: s.curator, allocators: "n/a (no history read)",
    perfFee: Number(s.performanceFee) / 1e16 + "%", liquidityAdapter: s.liquidityAdapter, maxRateApr: Number(s.maxRate) * 31536000 / 1e18,
    caps: s.caps.map((c) => `${c.kind} ${c.label} abs=${c.absoluteCap} rel=${c.relativeCap} alloc=${c.allocation}`),
    markets: s.markets.map((m) => `${m.id.slice(0, 10)} ${m.collateral.symbol}/${m.loan.symbol} lltv=${Number(m.params.lltv) / 1e16} supply=${m.totalSupplyAssets} borrowApy=${m.borrowApy.toFixed(4)}`),
    totalAssets: String(s.totalAssets), totalSupply: String(s.totalSupply), idle: String(s.idle),
  }, null, 1));
  console.log("DONE", vault, id);
}
main().catch((e) => { console.error("FAILED:", e.shortMessage ?? e.message); process.exit(1); });
