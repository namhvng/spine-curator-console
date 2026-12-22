/* Run after user-setup.ts: leaves the local vault with one pending change counting down, one ready, and one declined. */
import fs from "node:fs";
import assert from "node:assert/strict";
import { createPublicClient, createWalletClient, defineChain, http, parseUnits, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const RPC = "http://127.0.0.1:8545";
const deployer = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const chain = defineChain({ id: 4153, name: "rise-local", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC) });
const w = createWalletClient({ account: deployer, chain, transport: http(RPC) });
async function send(to: Address, data: Hex) {
  const r = await pub.waitForTransactionReceipt({ hash: await w.sendTransaction({ to, data }) });
  assert.equal(r.status, "success");
}

async function main() {
  const A = JSON.parse(fs.readFileSync("/tmp/user_addrs.json", "utf8"));
  process.env.NEXT_PUBLIC_ADDRESSES = JSON.stringify(A.addresses);
  const L = await import("../src/lib/actions");
  const ids = await import("../src/lib/ids");
  const { readVault } = await import("../src/lib/reader");
  const v = A.vault as Address;
  const sel = L.VAULT_SELECTORS.find((s) => s.name === "increaseAbsoluteCap")!.selector;
  // 1) caps now need 6 hours
  const inc = L.encVault("increaseTimelock", [sel, BigInt(6 * 3600)]);
  await send(v, L.encVault("multicall", [[L.encVault("submit", [inc]), inc]]));
  // 2) a cap raise, counting down
  const snap0 = await readVault(pub as never, v, undefined);
  const mc = snap0.caps.find((c) => c.kind === "market")!;
  await send(v, L.encVault("submit", [L.encVault("increaseAbsoluteCap", [mc.idData, mc.absoluteCap + parseUnits("250000", 6)])]));
  // 3) a fee change with no timelock: ready to accept
  await send(v, L.encVault("submit", [L.encVault("setPerformanceFee", [parseUnits("0.05", 18)])]));
  // 4) an allocator grant that is then declined
  const g = L.encVault("setIsAllocator", ["0x000000000000000000000000000000000000bEEF", true]);
  await send(v, L.encVault("submit", [g]));
  await send(v, L.encVault("revoke", [g]));
  const snap = await readVault(pub as never, v, undefined);
  console.log("pending:", snap.pending.map((p) => `${p.name} at ${p.executableAt} submitted ${p.submittedAt}`));
  console.log("history:", snap.timelockHistory.map((h) => `${h.kind} ${h.name}`));
  console.log("PA:", snap.publicAllocator);
  assert.equal(snap.pending.length, 2);
  assert.ok(snap.timelockHistory.some((h) => h.kind === "Declined" && h.name === "setIsAllocator"));
  assert.ok(snap.pending.every((p) => p.submittedAt));
  void ids;
}
main().catch((e) => { console.error(e); process.exit(1); });
