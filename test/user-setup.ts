/* Run after e2e.ts: a live vault with caps, a liquidity market and funded test wallet, for the Earn/Borrow UI test. */
import fs from "node:fs";
import assert from "node:assert/strict";
import { createPublicClient, createWalletClient, defineChain, http, parseUnits, type Address, type Hex, keccak256, encodeAbiParameters } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const RPC = "http://127.0.0.1:8545";
const KEYS = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
] as const;
const [deployer, sentinel, borrower, owner2] = KEYS.map((k) => privateKeyToAccount(k));
const chain = defineChain({ id: 4153, name: "rise-local", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC) });
const wallet = (acc = deployer) => createWalletClient({ account: acc, chain, transport: http(RPC) });

function art(path: string) {
  const j = JSON.parse(fs.readFileSync(path, "utf8"));
  return { abi: j.abi, bytecode: (j.bytecode?.object ?? j.bytecode) as Hex };
}
function combined(path: string, name: string) {
  const j = JSON.parse(fs.readFileSync(path, "utf8"));
  const key = Object.keys(j.contracts).find((k) => k.endsWith(`:${name}`))!;
  const c = j.contracts[key];
  return { abi: typeof c.abi === "string" ? JSON.parse(c.abi) : c.abi, bytecode: `0x${c.bin}` as Hex };
}
async function deploy(a: { abi: unknown; bytecode: Hex }, args: unknown[] = [], acc = deployer): Promise<Address> {
  const hash = await wallet(acc).deployContract({ abi: a.abi as never, bytecode: a.bytecode, args: args as never });
  const r = await pub.waitForTransactionReceipt({ hash });
  assert.equal(r.status, "success");
  return r.contractAddress!;
}
async function send(to: Address, data: Hex, acc = deployer) {
  const hash = await wallet(acc).sendTransaction({ to, data });
  const r = await pub.waitForTransactionReceipt({ hash });
  assert.equal(r.status, "success", `tx to ${to} reverted`);
  return r;
}

const V = "/home/claude/src/vault-v2/out";
const B = "/home/claude/src/morpho-blue/out";
const I = "/home/claude/src/morpho-blue-irm/out";

async function main() {
  const A = JSON.parse(fs.readFileSync("/tmp/e2e_addrs.json", "utf8"));
  process.env.NEXT_PUBLIC_ADDRESSES = JSON.stringify(A.addresses);
  const L = await import("../src/lib/actions");
  const ids = await import("../src/lib/ids");
  const { vaultV2FactoryAbi } = await import("../src/lib/abis/vaultV2FactoryAbi");
  const { adapterFactoryAbi } = await import("../src/lib/abis/adapterFactoryAbi");
  const { encodeFunctionData } = await import("viem");
  const { morpho, adaptiveCurveIrm: irm, vaultV2Factory, marketAdapterFactory } = A.addresses;
  const mockAbi = combined("/home/claude/testchain/mocks.json", "ERC20Mock").abi;
  const oracleArt = combined("/home/claude/testchain/mocks.json", "OracleMock");
  const mint = (t: Address, to: Address, a: bigint) => send(t, encodeFunctionData({ abi: mockAbi, functionName: "mint", args: [to, a] }));
  const usdc = A.usdc as Address, wbtc = A.wbtc as Address;

  // second collateral: WETH at 86% with its own oracle (1 WETH = 3,000 USDC)
  const weth = await deploy(combined("/home/claude/testchain/mocks.json", "ERC20Mock"), ["Wrapped Ether", "WETH", 18]);
  const wethOracle = await deploy(oracleArt);
  await send(wethOracle, encodeFunctionData({ abi: oracleArt.abi, functionName: "setPrice", args: [(BigInt(3000) * BigInt(10) ** BigInt(6) * BigInt(10) ** BigInt(36)) / BigInt(10) ** BigInt(18)] }));
  const { morphoAbi } = await import("../src/lib/abis/morphoAbi");
  if (!(await pub.readContract({ address: morpho, abi: morphoAbi, functionName: "isLltvEnabled", args: [parseUnits("0.86", 18)] }))) await send(morpho, L.encMorpho("enableLltv", [parseUnits("0.86", 18)]));
  const mpB = { loanToken: usdc, collateralToken: wbtc, oracle: A.oracle as Address, irm, lltv: parseUnits("0.77", 18) };
  const mpE = { loanToken: usdc, collateralToken: weth, oracle: wethOracle, irm, lltv: parseUnits("0.86", 18) };
  await send(morpho, L.encMorpho("createMarket", [mpE]));

  const salt = keccak256("0x02");
  await send(vaultV2Factory, encodeFunctionData({ abi: vaultV2FactoryAbi, functionName: "createVaultV2", args: [deployer.address, usdc, salt] }));
  const vault = (await pub.readContract({ address: vaultV2Factory, abi: vaultV2FactoryAbi, functionName: "vaultV2", args: [deployer.address, usdc, salt] })) as Address;
  await send(marketAdapterFactory, encodeFunctionData({ abi: adapterFactoryAbi, functionName: "createMorphoMarketV1AdapterV2", args: [vault] }));
  const adapter = (await pub.readContract({ address: marketAdapterFactory, abi: adapterFactoryAbi, functionName: "morphoMarketV1AdapterV2", args: [vault] })) as Address;

  const big = parseUnits("10000000", 6), one = parseUnits("1", 18);
  const now = (inner: Hex) => [L.encVault("submit", [inner]), inner];
  const calls: Hex[] = [
    L.encVault("setCurator", [deployer.address]),
    ...now(L.encVault("setIsAllocator", [deployer.address, true])),
    L.encVault("setName", ["DACM USDC Prime"]),
    L.encVault("setSymbol", ["dmUSDC"]),
    ...now(L.encVault("addAdapter", [adapter])),
    ...now(L.encVault("increaseAbsoluteCap", [ids.adapterIdData(adapter), big])),
    ...now(L.encVault("increaseRelativeCap", [ids.adapterIdData(adapter), one])),
  ];
  for (const mp of [mpB, mpE]) {
    calls.push(...now(L.encVault("increaseAbsoluteCap", [ids.collateralIdData(mp.collateralToken), parseUnits("2000000", 6)])));
    calls.push(...now(L.encVault("increaseRelativeCap", [ids.collateralIdData(mp.collateralToken), one])));
    calls.push(...now(L.encVault("increaseAbsoluteCap", [ids.marketIdData(adapter, mp), parseUnits("1000000", 6)])));
    calls.push(...now(L.encVault("increaseRelativeCap", [ids.marketIdData(adapter, mp), one])));
  }
  calls.push(...now(L.encVault("setPerformanceFeeRecipient", [deployer.address])));
  calls.push(...now(L.encVault("setPerformanceFee", [parseUnits("0.1", 18)])));
  await send(vault, L.encVault("multicall", [calls]));
  await send(vault, L.encVault("setLiquidityAdapterAndData", [adapter, ids.marketData(mpB)]));
  await send(vault, L.encVault("setMaxRate", [parseUnits("2", 18) / BigInt(31_536_000)]));

  // dead deposit, seed liquidity, and lend some to the WBTC market
  await mint(usdc, deployer.address, parseUnits("2000000", 6));
  await send(usdc, L.encErc20("approve", [vault, BigInt(2) ** BigInt(256) - BigInt(1)]));
  await send(vault, L.encVault("mint", [BigInt(10) ** BigInt(12), "0x000000000000000000000000000000000000dEaD"]));
  await send(vault, L.encVault("deposit", [parseUnits("120000", 6), borrower.address]));
  await send(vault, L.encVault("setLiquidityAdapterAndData", [adapter, ids.marketData(mpE)]));
  await send(vault, L.encVault("deposit", [parseUnits("180000", 6), borrower.address]));

  // another borrower uses the WETH market
  await mint(weth, borrower.address, parseUnits("100", 18));
  await send(weth, L.encErc20("approve", [morpho, BigInt(2) ** BigInt(256) - BigInt(1)]), borrower);
  await send(morpho, L.encMorpho("supplyCollateral", [mpE, parseUnits("100", 18), borrower.address, "0x"]), borrower);
  await send(morpho, L.encMorpho("borrow", [mpE, parseUnits("150000", 6), BigInt(0), borrower.address, borrower.address]), borrower);

  // the UI test wallet (account 0): USDC to deposit and WETH to borrow against
  await mint(weth, deployer.address, parseUnits("10", 18));

  const out = { vault, adapter, usdc, wbtc, weth, marketB: ids.morphoMarketId(mpB), marketE: ids.morphoMarketId(mpE), addresses: A.addresses };
  fs.writeFileSync("/tmp/user_addrs.json", JSON.stringify(out, null, 1));
  console.log("USER SETUP OK", out);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
