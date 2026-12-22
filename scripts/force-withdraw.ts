// Force-withdraw for one depositor (Vault V2 forceDeallocate + withdraw, in one vault.multicall).
// Pulls what a normal withdraw can't pay out of the vault's other markets, for the curator's penalty
// (taken from the depositor's shares, left in the vault). Only unborrowed liquidity can be pulled.
//
// Prepare only (no key needed; prints the plan and writes a Safe Transaction Builder file):
//   VAULT=0x… ACCOUNT=0x<depositor> AMOUNT=100000|max npx tsx scripts/force-withdraw.ts
// Send from a key the depositor controls:
//   … KEY_FILE=path/to/key SEND=1 npx tsx scripts/force-withdraw.ts
// Optional: RECEIVER=0x… (defaults to ACCOUNT), OUT=force-withdraw.json, RPC=https://…
import fs from "node:fs";
import { createPublicClient, createWalletClient, formatUnits, getAddress, http, parseUnits, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { chain } from "../src/lib/config";
import { readVault } from "../src/lib/reader";
import { forcePlan, forceWithdrawTx } from "../src/lib/user";
import { vaultV2Abi } from "../src/lib/abis/vaultV2Abi";

async function main() {
  const vault = getAddress(process.env.VAULT!);
  const account = getAddress(process.env.ACCOUNT!);
  const receiver = getAddress(process.env.RECEIVER || account);
  const pub = createPublicClient({ chain, transport: http(process.env.RPC) });
  const snap = await readVault(pub as never, vault, undefined, undefined, { history: false });
  const d = snap.asset.decimals;
  const f = (x: bigint) => `${formatUnits(x, d)} ${snap.asset.symbol}`;
  const shares = (await pub.readContract({ address: vault, abi: vaultV2Abi, functionName: "balanceOf", args: [account] })) as bigint;
  const held = (await pub.readContract({ address: vault, abi: vaultV2Abi, functionName: "previewRedeem", args: [shares] })) as bigint;

  const probe = forcePlan(snap, BigInt(0), held);
  const want = (process.env.AMOUNT || "max") === "max" ? probe.max : parseUnits(process.env.AMOUNT!, d);
  const plan = forcePlan(snap, want, held);
  console.log(`vault ${snap.name} (${vault})`);
  console.log(`depositor ${account}: ${f(held)}`);
  console.log(`normal withdraw can pay now: ${f(plan.normal)}; force-withdraw can add up to ${f(plan.extra)} from other markets`);
  console.log(`penalty ${Number(plan.penaltyWad) / 1e16}% of the amount pulled; max withdrawable now ${f(plan.max)}`);
  if (want > plan.max) throw new Error(`asked for ${f(want)}, but at most ${f(plan.max)} can be withdrawn now`);
  if (want <= plan.normal) console.log(`note: ${f(want)} fits a normal withdraw; no force-withdraw needed (the transaction still works)`);
  for (const p of plan.pulls) console.log(`  pull ${f(p.amount)} from ${p.market.collateral.symbol}/${p.market.loan.symbol} ${Number(p.market.params.lltv) / 1e16}% (${p.market.id})`);
  console.log(`withdraw ${f(want)} to ${receiver}; fee ${f(plan.fee)}`);

  const tx = forceWithdrawTx(snap, plan, want, account, receiver);
  await pub.call({ account, to: tx.to, data: tx.data }); // simulate as the depositor
  console.log("simulation: ok");

  if (process.env.SEND === "1") {
    const acct = privateKeyToAccount(fs.readFileSync(process.env.KEY_FILE!, "utf8").trim() as Hex);
    if (acct.address !== account) throw new Error("KEY_FILE is not ACCOUNT's key");
    const wal = createWalletClient({ chain, account: acct, transport: http(process.env.RPC) });
    const hash = await wal.sendTransaction({ to: tx.to, data: tx.data, chain, account: acct });
    const r = await pub.waitForTransactionReceipt({ hash });
    console.log(r.status === "success" ? `✓ sent ${hash}` : `REVERTED ${hash}`);
  } else {
    const out = process.env.OUT || "force-withdraw.json";
    const builder = {
      version: "1.0", chainId: String(chain.id), createdAt: Date.now(),
      meta: { name: `Force-withdraw ${f(want)} from ${snap.name}`, description: `forceDeallocate ${plan.pulls.length} market(s) + withdraw; fee ${f(plan.fee)}` },
      transactions: [{ to: tx.to, value: "0", data: tx.data, contractMethod: null, contractInputsValues: null }],
    };
    fs.writeFileSync(out, JSON.stringify(builder, null, 2));
    console.log(`\nSend from ${account} (wallet, Safe or custody), on RISE (chain ${chain.id}):\n  to:    ${tx.to}\n  value: 0\n  data:  ${tx.data}\nSafe Transaction Builder file: ${out}`);
  }
}
main().catch((e) => { console.error("FAILED:", e.shortMessage ?? e.message); process.exit(1); });
