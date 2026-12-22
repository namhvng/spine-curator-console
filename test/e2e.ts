/* End-to-end test of the console's library against real Morpho / Vault V2 / Safe bytecode on anvil (chain id 4153). */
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
  // ---- deploy the RISE stack locally ----
  const morpho = await deploy(art(`${B}/Morpho.sol/Morpho.json`), [deployer.address]);
  const irm = await deploy(art(`${I}/AdaptiveCurveIrm.sol/AdaptiveCurveIrm.json`), [morpho]);
  const vaultFactory = await deploy(art(`${V}/VaultV2Factory.sol/VaultV2Factory.json`));
  const adapterFactory = await deploy(art(`${V}/MorphoMarketV1AdapterV2Factory.sol/MorphoMarketV1AdapterV2Factory.json`), [morpho, irm]);
  const registryList = await deploy(art(`${V}/RegistryList.sol/RegistryList.json`));
  const marketRegistry = await deploy(art(`${V}/MorphoMarketV1RegistryV2.sol/MorphoMarketV1RegistryV2.json`), [adapterFactory]);
  const pa = await deploy(art(`${V}/BluePublicAllocator.sol/BluePublicAllocator.json`), [vaultFactory]);
  const usdc = await deploy(combined("/home/claude/testchain/mocks.json", "ERC20Mock"), ["USD Coin", "USDC", 6]);
  const wbtc = await deploy(combined("/home/claude/testchain/mocks.json", "ERC20Mock"), ["Wrapped BTC", "WBTC", 8]);
  const oracle = await deploy(combined("/home/claude/testchain/mocks.json", "OracleMock"));
  const safeSingleton = await deploy(combined("/home/claude/testchain/safe.json", "SafeL2"));
  const safeFactory = await deploy(combined("/home/claude/testchain/safe.json", "SafeProxyFactory"));
  const multiSend = await deploy(combined("/home/claude/testchain/safe.json", "MultiSendCallOnly"));

  process.env.NEXT_PUBLIC_ADDRESSES = JSON.stringify({ morpho, adaptiveCurveIrm: irm, vaultV2Factory: vaultFactory, marketAdapterFactory: adapterFactory, registryList, marketRegistryV2: marketRegistry, publicAllocator: pa, multiSendCallOnly: multiSend });
  const L = await import("../src/lib/actions");
  const ids = await import("../src/lib/ids");
  const R = await import("../src/lib/reader");
  const S = await import("../src/lib/safe");
  const { ADDR } = await import("../src/lib/config");
  const { vaultV2Abi } = await import("../src/lib/abis/vaultV2Abi");
  const { adapterAbi } = await import("../src/lib/abis/adapterAbi");
  const { safeAbi } = await import("../src/lib/abis/safeAbi");
  const { vaultV2FactoryAbi } = await import("../src/lib/abis/vaultV2FactoryAbi");
  const { adapterFactoryAbi } = await import("../src/lib/abis/adapterFactoryAbi");
  const { publicAllocatorAbi } = await import("../src/lib/abis/publicAllocatorAbi");
  const { encodeFunctionData } = await import("viem");
  assert.equal(ADDR.morpho, morpho);

  const mockAbi = combined("/home/claude/testchain/mocks.json", "ERC20Mock").abi;
  const mint = (t: Address, to: Address, a: bigint) => send(t, encodeFunctionData({ abi: mockAbi, functionName: "mint", args: [to, a] }));
  const oracleAbi = combined("/home/claude/testchain/mocks.json", "OracleMock").abi;
  // 1 WBTC (8 dec) = 60,000 USDC (6 dec): price = 60000e6 * 1e36 / 1e8
  await send(oracle, encodeFunctionData({ abi: oracleAbi, functionName: "setPrice", args: [(BigInt(60000) * BigInt(10) ** BigInt(6) * BigInt(10) ** BigInt(36)) / BigInt(10) ** BigInt(8)] }));

  // Morpho governance (on RISE this is already done by Morpho)
  await send(morpho, L.encMorpho("enableIrm", [irm]));
  await send(morpho, L.encMorpho("enableLltv", [parseUnits("0.77", 18)]));
  await send(registryList, encodeFunctionData({ abi: (await import("../src/lib/abis/registryListAbi")).registryListAbi, functionName: "addSubRegistry", args: [marketRegistry] }));

  // ---- Deploy tab: market ----
  const mp = { loanToken: usdc, collateralToken: wbtc, oracle, irm, lltv: parseUnits("0.77", 18) };
  await send(morpho, L.encMorpho("createMarket", [mp]));
  const marketId = ids.morphoMarketId(mp);
  const onchain = await R.readMarketParams(pub as never, marketId);
  assert.equal(onchain?.collateralToken.toLowerCase(), wbtc.toLowerCase(), "market id matches Morpho");

  // ---- Deploy tab: vault + adapter ----
  const salt = keccak256("0x01");
  await send(vaultFactory, encodeFunctionData({ abi: vaultV2FactoryAbi, functionName: "createVaultV2", args: [deployer.address, usdc, salt] }));
  const vault = (await pub.readContract({ address: vaultFactory, abi: vaultV2FactoryAbi, functionName: "vaultV2", args: [deployer.address, usdc, salt] })) as Address;
  assert.ok(await pub.readContract({ address: vaultFactory, abi: vaultV2FactoryAbi, functionName: "isVaultV2", args: [vault] }));
  await send(adapterFactory, encodeFunctionData({ abi: adapterFactoryAbi, functionName: "createMorphoMarketV1AdapterV2", args: [vault] }));
  const adapter = (await pub.readContract({ address: adapterFactory, abi: adapterFactoryAbi, functionName: "morphoMarketV1AdapterV2", args: [vault] })) as Address;

  // cap ids must match the adapter's own ids()
  const onchainIds = (await pub.readContract({ address: adapter, abi: adapterAbi, functionName: "ids", args: [mp] })) as Hex[];
  assert.deepEqual(onchainIds, [ids.capId(ids.adapterIdData(adapter)), ids.capId(ids.collateralIdData(wbtc)), ids.capId(ids.marketIdData(adapter, mp))], "cap ids match adapter.ids()");
  assert.equal(ids.morphoMarketId(mp), keccak256(encodeAbiParameters([{ type: "tuple", components: ids.marketParamsComponents }], [mp])));

  // dead deposit
  await mint(usdc, deployer.address, parseUnits("1000000", 6));
  await send(usdc, L.encErc20("approve", [vault, BigInt(2) ** BigInt(256) - BigInt(1)]));
  await send(vault, L.encVault("mint", [BigInt(10) ** BigInt(12), "0x000000000000000000000000000000000000dEaD"]));

  // ---- Owner tab ----
  await send(vault, L.encVault("multicall", [[L.encVault("setCurator", [deployer.address]), L.encVault("setIsSentinel", [sentinel.address, true]), L.encVault("setName", ["DACM USDC"]), L.encVault("setSymbol", ["dUSDC"])]]));

  // ---- Curator tab: timelock 0, so submit + execute in one vault.multicall ----
  const curatorCalls: Hex[] = [];
  const tl = (inner: Hex) => curatorCalls.push(L.encVault("submit", [inner]), inner);
  tl(L.encVault("setAdapterRegistry", [registryList]));
  tl(L.encVault("addAdapter", [adapter]));
  tl(L.encVault("setIsAllocator", [deployer.address, true]));
  tl(L.encVault("setIsAllocator", [pa, true]));
  for (const idData of [ids.adapterIdData(adapter), ids.collateralIdData(wbtc), ids.marketIdData(adapter, mp)]) {
    tl(L.encVault("increaseAbsoluteCap", [idData, parseUnits("500000", 6)]));
    tl(L.encVault("increaseRelativeCap", [idData, parseUnits("1", 18)]));
  }
  tl(L.encVault("setPerformanceFeeRecipient", [deployer.address]));
  tl(L.encVault("setPerformanceFee", [parseUnits("0.1", 18)]));
  tl(L.encVault("setForceDeallocatePenalty", [adapter, parseUnits("0.01", 18)]));
  await send(vault, L.encVault("multicall", [curatorCalls]));

  // abdicate setAdapterRegistry after setting it
  await send(vault, L.encVault("multicall", [[L.encVault("submit", [L.encVault("abdicate", [L.selectorOf(vaultV2Abi, "setAdapterRegistry")])]), L.encVault("abdicate", [L.selectorOf(vaultV2Abi, "setAdapterRegistry")])]]));

  // ---- Allocator tab ----
  await send(vault, L.encVault("setLiquidityAdapterAndData", [adapter, ids.marketData(mp)]));
  await send(vault, L.encVault("setMaxRate", [parseUnits("2", 18) / BigInt(31_536_000)]));
  await send(vault, L.encVault("deposit", [parseUnits("100000", 6), deployer.address]));

  // a borrower takes 80% of the market
  await mint(wbtc, borrower.address, parseUnits("10", 8));
  await send(wbtc, L.encErc20("approve", [morpho, BigInt(2) ** BigInt(256) - BigInt(1)]), borrower);
  await send(morpho, L.encMorpho("supplyCollateral", [mp, parseUnits("10", 8), borrower.address, "0x"]), borrower);
  await send(morpho, L.encMorpho("borrow", [mp, parseUnits("80000", 6), BigInt(0), borrower.address, borrower.address]), borrower);

  // raise a timelock, then submit a cap increase that stays pending
  const sel = L.selectorOf(vaultV2Abi, "increaseAbsoluteCap");
  await send(vault, L.encVault("multicall", [[L.encVault("submit", [L.encVault("increaseTimelock", [sel, BigInt(3 * 86400)])]), L.encVault("increaseTimelock", [sel, BigInt(3 * 86400)])]]));
  const pendingInner = L.encVault("increaseAbsoluteCap", [ids.marketIdData(adapter, mp), parseUnits("900000", 6)]);
  await send(vault, L.vaultSubmit(vault, "cap", pendingInner).data);

  // Public Allocator config (allocator calls)
  await send(pa, encodeFunctionData({ abi: publicAllocatorAbi, functionName: "setIsActiveAdapter", args: [vault, adapter, true] }));
  await send(pa, encodeFunctionData({ abi: publicAllocatorAbi, functionName: "setAbsoluteCap", args: [vault, adapter, mp, parseUnits("200000", 6)] }));
  await send(pa, encodeFunctionData({ abi: publicAllocatorAbi, functionName: "setCanPullFromIdle", args: [vault, true] }));

  // ---- Dashboard read ----
  const snap = await R.readVault(pub as never, vault, BigInt(0));
  assert.equal(snap.logsError, undefined, snap.logsError);
  assert.equal(snap.name, "DACM USDC");
  assert.equal(snap.asset.symbol, "USDC");
  assert.equal(snap.curator, deployer.address);
  assert.equal(snap.performanceFee, parseUnits("0.1", 18));
  assert.equal(snap.adapters.length, 1);
  assert.ok(snap.adapters[0].isBlue, "adapter detected as Blue adapter");
  assert.ok(snap.allocators.map((a) => a.toLowerCase()).includes(deployer.address.toLowerCase()));
  assert.ok(snap.publicAllocator.isAllocator && snap.publicAllocator.canPullFromIdle);
  assert.deepEqual(snap.sentinels, [sentinel.address]);
  assert.equal(snap.timelocks.find((t) => t.name === "increaseAbsoluteCap")?.timelock, BigInt(3 * 86400));
  assert.ok(snap.timelocks.find((t) => t.name === "setAdapterRegistry")?.abdicated);
  assert.equal(snap.pending.length, 1);
  assert.equal(snap.pending[0].name, "increaseAbsoluteCap");
  assert.equal(snap.markets.length, 1);
  const m = snap.markets[0];
  assert.ok(Math.abs(m.utilization - 0.8) < 0.01, `utilization ${m.utilization}`);
  assert.ok(m.borrowApy > 0 && m.rateAtTargetApr > 0.03 && m.rateAtTargetApr < 0.05, `rates ${m.borrowApy} ${m.rateAtTargetApr}`);
  const kinds = snap.caps.map((c) => c.kind).sort();
  assert.deepEqual(kinds, ["adapter", "collateral", "market"]);
  assert.ok(snap.caps.find((c) => c.kind === "market")?.label.startsWith("WBTC/USDC 77% (0x"));
  console.log("dashboard ok:", { totalAssets: snap.totalAssets, util: m.utilization.toFixed(3), borrowApy: m.borrowApy.toFixed(4), pending: snap.pending.map((p) => p.name) });

  // ---- Sentinel tab: revoke the pending cap, zero the market caps, deallocate what is withdrawable ----
  await send(vault, L.encVault("revoke", [pendingInner]), sentinel);
  await send(vault, L.encVault("decreaseAbsoluteCap", [ids.marketIdData(adapter, mp), BigInt(0)]), sentinel);
  await send(vault, L.encVault("decreaseRelativeCap", [ids.marketIdData(adapter, mp), BigInt(0)]), sentinel);
  await send(vault, L.encVault("deallocate", [adapter, ids.marketData(mp), parseUnits("10000", 6)]), sentinel);
  const snap2 = await R.readVault(pub as never, vault, BigInt(0));
  assert.equal(snap2.pending.length, 0);
  assert.equal(snap2.caps.find((c) => c.kind === "market")?.absoluteCap, BigInt(0));
  assert.ok(snap2.idle >= parseUnits("10000", 6));

  // ---- Safe flow: 2-of-2 Safe becomes curator, batch of two calls via MultiSendCallOnly ----
  const setupData = encodeFunctionData({ abi: safeAbi, functionName: "setup", args: [[deployer.address, owner2.address], BigInt(2), "0x0000000000000000000000000000000000000000", "0x", "0x0000000000000000000000000000000000000000", "0x0000000000000000000000000000000000000000", BigInt(0), "0x0000000000000000000000000000000000000000"] });
  const pfAbi = combined("/home/claude/testchain/safe.json", "SafeProxyFactory").abi;
  const rc = await send(safeFactory, encodeFunctionData({ abi: pfAbi, functionName: "createProxyWithNonce", args: [safeSingleton, setupData, BigInt(1)] }));
  const created = rc.logs.find((l) => l.address.toLowerCase() === safeFactory.toLowerCase())!;
  const safe = ("0x" + created.topics[1]!.slice(26)) as Address;
  await send(vault, L.encVault("setCurator", [safe]));

  const newAllocator = "0x1111111111111111111111111111111111111111" as Address;
  const inner = L.encVault("setIsAllocator", [newAllocator, true]);
  const actions = [L.vaultSubmit(vault, "allocator", inner), L.vaultExecute(vault, "allocator", inner)];
  const nonce = (await pub.readContract({ address: safe, abi: safeAbi, functionName: "nonce" })) as bigint;
  const tx = S.buildSafeTx(actions, nonce);
  assert.equal(tx.to, multiSend);
  const hash = S.safeTxHash(4153, safe, tx);
  const onchainHash = await pub.readContract({ address: safe, abi: safeAbi, functionName: "getTransactionHash", args: [tx.to, tx.value, tx.data, tx.operation, tx.safeTxGas, tx.baseGas, tx.gasPrice, tx.gasToken, tx.refundReceiver, tx.nonce] });
  assert.equal(hash, onchainHash, "Safe tx hash matches the Safe contract");

  // owner2 signs offline, package round-trips, deployer executes with a pre-validated signature
  const sig2 = await owner2.signTypedData(S.safeTypedData(4153, safe, tx));
  const pkg = S.decodePackage(S.encodePackage({ v: 1, chainId: 4153, safe, tx, labels: actions.map((a) => a.label), sigs: [{ signer: owner2.address, signature: sig2 }] }));
  assert.equal(pkg.tx.nonce, tx.nonce);
  const sigs = S.combineSignatures([...pkg.sigs, { signer: deployer.address, signature: S.approvedBySender(deployer.address) }]);
  await send(safe, encodeFunctionData({ abi: safeAbi, functionName: "execTransaction", args: [tx.to, tx.value, tx.data, tx.operation, tx.safeTxGas, tx.baseGas, tx.gasPrice, tx.gasToken, tx.refundReceiver, sigs] }));
  assert.ok(await pub.readContract({ address: vault, abi: vaultV2Abi, functionName: "isAllocator", args: [newAllocator] }), "Safe batch executed");

  // Tx Builder JSON shape
  const tb = S.txBuilderJson(4153, safe, actions, "test");
  assert.equal(tb.transactions.length, 2);
  console.log("describe:", L.describeCall(inner));
  fs.writeFileSync("/tmp/e2e_addrs.json", JSON.stringify({ vault, adapter, safe, usdc, wbtc, oracle, irm, addresses: JSON.parse(process.env.NEXT_PUBLIC_ADDRESSES!) }, null, 1));
  console.log("ALL CHECKS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
