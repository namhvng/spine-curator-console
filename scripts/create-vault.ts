// Usage (on a machine that can reach RISE): KEY_FILE=/path/to/key npx tsx scripts/create-vault.ts
/* Creates DACM USDC Prime on RISE with the curator console's own encoders, then reads it back with the dashboard reader. */
import fs from "node:fs";
import { createPublicClient, createWalletClient, encodeFunctionData, http, keccak256, toHex, parseUnits, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { chain, ADDR, DEAD } from "../src/lib/config";
import * as L from "../src/lib/actions";
import * as ids from "../src/lib/ids";
import { readVault, readMany } from "../src/lib/reader";
import { vaultV2FactoryAbi } from "../src/lib/abis/vaultV2FactoryAbi";
import { adapterFactoryAbi } from "../src/lib/abis/adapterFactoryAbi";
import { morphoAbi } from "../src/lib/abis/morphoAbi";

const USDC = "0xe436820ba0C69702c1d3E601d421c0eF38262739" as Address;
const MARKET = "0x001b593f1a54d39a7350459f4ac97bf08518c82467d2d9dc149852eb2e94883e" as Hex; // USDC.e / WETH 86%
const acct = privateKeyToAccount(fs.readFileSync(process.env.KEY_FILE!, "utf8").trim() as Hex);
const pub = createPublicClient({ chain, transport: http() });
const wal = createWalletClient({ chain, account: acct, transport: http() });
const state = fs.existsSync(process.env.STATE_FILE || "state.json") ? JSON.parse(fs.readFileSync(process.env.STATE_FILE || "state.json", "utf8")) : {};
const save = () => fs.writeFileSync(process.env.STATE_FILE || "state.json", JSON.stringify(state, null, 1));

async function send(label: string, to: Address, data: Hex) {
  // Simulate first. RISE's public RPC is load-balanced and a node can lag a block behind the
  // previous transaction, so retry a failed simulation a few times before giving up.
  for (let i = 0; ; i++) {
    try {
      await pub.call({ account: acct.address, to, data });
      break;
    } catch (e) {
      if (i >= 9) throw e;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  const hash = await wal.sendTransaction({ to, data, chain, account: acct });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${label} reverted ${hash}`);
  console.log(`✓ ${label}  ${hash}`);
  await new Promise((res) => setTimeout(res, 4000)); // let every RPC node catch up before the next step
  return r;
}

async function main() {
  const me = acct.address;
  console.log("wallet", me, "ETH", Number(await pub.getBalance({ address: me })) / 1e18);
  const [p] = await readMany(pub as never, [{ address: ADDR.morpho, abi: morphoAbi, functionName: "idToMarketParams", args: [MARKET] }]);
  const mp = { loanToken: p[0], collateralToken: p[1], oracle: p[2], irm: p[3], lltv: p[4] } as ids.MarketParams;
  if (mp.loanToken.toLowerCase() !== USDC.toLowerCase()) throw new Error("market loan token is not USDC.e");
  console.log("market", MARKET, "collateral", mp.collateralToken, "lltv", Number(mp.lltv) / 1e16);

  // 1. vault (Deploy tab: createVaultV2)
  if (!state.vault) {
    const salt = keccak256(toHex(`DACM USDC Prime ${Date.now()}`));
    await send("Create vault", ADDR.vaultV2Factory, encodeFunctionData({ abi: vaultV2FactoryAbi, functionName: "createVaultV2", args: [me, USDC, salt] }));
    state.vault = (await pub.readContract({ address: ADDR.vaultV2Factory, abi: vaultV2FactoryAbi, functionName: "vaultV2", args: [me, USDC, salt] })) as Address;
    save();
  }
  const vault = state.vault as Address;
  console.log("vault", vault);

  // 2. adapter (Deploy tab: createMorphoMarketV1AdapterV2)
  if (!state.adapter) {
    await send("Create Morpho market adapter", ADDR.marketAdapterFactory, encodeFunctionData({ abi: adapterFactoryAbi, functionName: "createMorphoMarketV1AdapterV2", args: [vault] }));
    state.adapter = (await pub.readContract({ address: ADDR.marketAdapterFactory, abi: adapterFactoryAbi, functionName: "morphoMarketV1AdapterV2", args: [vault] })) as Address;
    save();
  }
  const adapter = state.adapter as Address;
  console.log("adapter", adapter);

  // 3. owner: curator, name, symbol (Owner tab)
  if (!state.owner) {
    await send("Owner: curator, name, symbol", vault, L.encVault("multicall", [[
      L.encVault("setCurator", [me]), L.encVault("setName", ["DACM USDC Prime"]), L.encVault("setSymbol", ["dacmprimeUSDC"]),
    ]]));
    state.owner = true; save();
  }

  // 4. curator: allocator, adapter, caps, fees (Curator tab; timelocks are 0 so submit + execute together)
  if (!state.curator) {
    const now = (inner: Hex) => [L.encVault("submit", [inner]), inner];
    const cap = parseUnits("10000", 6), one = parseUnits("1", 18);
    await send("Curator: allocator, adapter, caps, fee", vault, L.encVault("multicall", [[
      ...now(L.encVault("setIsAllocator", [me, true])),
      ...now(L.encVault("addAdapter", [adapter])),
      ...now(L.encVault("increaseAbsoluteCap", [ids.adapterIdData(adapter), cap])),
      ...now(L.encVault("increaseRelativeCap", [ids.adapterIdData(adapter), one])),
      ...now(L.encVault("increaseAbsoluteCap", [ids.collateralIdData(mp.collateralToken), cap])),
      ...now(L.encVault("increaseRelativeCap", [ids.collateralIdData(mp.collateralToken), one])),
      ...now(L.encVault("increaseAbsoluteCap", [ids.marketIdData(adapter, mp), cap])),
      ...now(L.encVault("increaseRelativeCap", [ids.marketIdData(adapter, mp), one])),
      ...now(L.encVault("setPerformanceFeeRecipient", [me])),
      ...now(L.encVault("setPerformanceFee", [parseUnits("0.1", 18)])),
    ]]));
    state.curator = true; save();
  }

  // 5. allocator: liquidity market and max rate (Allocator tab)
  if (!state.allocator) {
    await send("Allocator: liquidity market + max rate", vault, L.encVault("multicall", [[
      L.encVault("setLiquidityAdapterAndData", [adapter, ids.marketData(mp)]),
      L.encVault("setMaxRate", [parseUnits("2", 18) / BigInt(31_536_000)]),
    ]]));
    state.allocator = true; save();
  }

  // 6. dead deposit (Deploy tab): 1e12 shares to 0xdead, costs ~1 wei of USDC
  if (!state.dead) {
    await send("Approve USDC.e for the vault", USDC, L.encErc20("approve", [vault, parseUnits("10", 6)]));
    await send("Dead deposit (1e12 shares to 0x…dEaD)", vault, L.encVault("mint", [BigInt(10) ** BigInt(12), DEAD]));
    state.dead = true; save();
  }

  // read back with the dashboard reader (no log history)
  const s = await readVault(pub as never, vault, undefined, undefined, { history: false });
  console.log(JSON.stringify({
    name: s.name, symbol: s.symbol, asset: s.asset.symbol, owner: s.owner, curator: s.curator, perfFee: Number(s.performanceFee) / 1e16 + "%",
    liquidityAdapter: s.liquidityAdapter, adapters: s.adapters.map((a) => [a.address, a.isBlue]),
    caps: s.caps.map((c) => `${c.kind} ${c.label} abs=${c.absoluteCap} rel=${c.relativeCap} alloc=${c.allocation}`),
    markets: s.markets.map((m) => `${m.collateral.symbol}/${m.loan.symbol} supply=${m.totalSupplyAssets} borrow=${m.totalBorrowAssets} util=${m.utilization.toFixed(3)} borrowApy=${m.borrowApy.toFixed(4)}`),
    totalAssets: String(s.totalAssets), totalSupply: String(s.totalSupply),
  }, null, 1));
  console.log("DONE", vault);
}
main().catch((e) => { console.error("FAILED:", e.shortMessage ?? e.message); process.exit(1); });
