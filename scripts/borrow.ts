// Wraps ETH, posts it as collateral and borrows from the vault's Morpho market.
// Usage: KEY_FILE=... STATE_FILE=... WRAP=0.001 BORROW=0.5 npx tsx scripts/borrow.ts
import fs from "node:fs";
import { createPublicClient, createWalletClient, formatUnits, http, parseAbi, parseEther, parseUnits, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { chain, ADDR } from "../src/lib/config";
import { encMorpho, encErc20 } from "../src/lib/actions";
import { morphoAbi } from "../src/lib/abis/morphoAbi";
import { erc20Abi, oracleAbi } from "../src/lib/abis/erc20Abi";
import { readMany } from "../src/lib/reader";

const acct = privateKeyToAccount(fs.readFileSync(process.env.KEY_FILE!, "utf8").trim() as Hex);
const pub = createPublicClient({ chain, transport: http() });
const wal = createWalletClient({ chain, account: acct, transport: http() });
const state = JSON.parse(fs.readFileSync(process.env.STATE_FILE!, "utf8"));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const wethAbi = parseAbi(["function deposit() payable"]);

async function send(label: string, to: Address, data: Hex, value?: bigint) {
  for (let i = 0; ; i++) {
    try { await pub.call({ account: acct.address, to, data, value }); break; }
    catch (e) { if (i >= 8) throw new Error(`${label}: ${(e as Error).message.split("\n")[0]}`); await sleep(3000); }
  }
  const hash = await wal.sendTransaction({ to, data, value, chain, account: acct });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${label} reverted: ${hash}`);
  console.log(`✓ ${label}  ${hash}`);
  await sleep(4000);
}

async function main() {
  const id = state.market as Hex;
  const [p] = await readMany(pub as never, [{ address: ADDR.morpho, abi: morphoAbi, functionName: "idToMarketParams", args: [id] }]);
  const mp = { loanToken: p[0], collateralToken: p[1], oracle: p[2], irm: p[3], lltv: p[4] } as const;
  const weth = mp.collateralToken as Address;
  const wrap = parseEther(process.env.WRAP || "0.001");
  const borrow = parseUnits(process.env.BORROW || "0.5", 6);
  const [m, price, ethBal, wethBal] = await Promise.all([
    pub.readContract({ address: ADDR.morpho, abi: morphoAbi, functionName: "market", args: [id] }) as Promise<readonly bigint[]>,
    pub.readContract({ address: mp.oracle, abi: oracleAbi, functionName: "price" }) as Promise<bigint>,
    pub.getBalance({ address: acct.address }),
    pub.readContract({ address: weth, abi: erc20Abi, functionName: "balanceOf", args: [acct.address] }) as Promise<bigint>,
  ]);
  const liquidity = m[0] - m[2];
  console.log(`market ${id.slice(0, 10)}… WETH ${weth} lltv ${Number(mp.lltv) / 1e16}%`);
  console.log(`wallet ETH ${formatUnits(ethBal, 18)}, WETH ${formatUnits(wethBal, 18)}; market liquidity ${formatUnits(liquidity, 6)} USDC.e; WETH price ${Number(price) / 1e36 * 1e12} USDC.e`);
  if (liquidity < borrow) throw new Error("not enough liquidity in the market");
  const collValue = (wrap * price) / BigInt(10) ** BigInt(36);
  console.log(`collateral value ≈ ${formatUnits(collValue, 6)} USDC.e → LTV ≈ ${(Number(borrow) / Number(collValue) * 100).toFixed(1)}%`);

  if (wethBal < wrap) await send(`wrap ${formatUnits(wrap, 18)} ETH → WETH`, weth, "0xd0e30db0", wrap);
  await send("approve WETH for Morpho", weth, encErc20("approve", [ADDR.morpho, wrap]));
  await send(`supply ${formatUnits(wrap, 18)} WETH as collateral`, ADDR.morpho, encMorpho("supplyCollateral", [mp, wrap, acct.address, "0x"]));
  await send(`borrow ${formatUnits(borrow, 6)} USDC.e`, ADDR.morpho, encMorpho("borrow", [mp, borrow, BigInt(0), acct.address, acct.address]));

  const [pos, mk, usdc] = await Promise.all([
    pub.readContract({ address: ADDR.morpho, abi: morphoAbi, functionName: "position", args: [id, acct.address] }) as Promise<readonly bigint[]>,
    pub.readContract({ address: ADDR.morpho, abi: morphoAbi, functionName: "market", args: [id] }) as Promise<readonly bigint[]>,
    pub.readContract({ address: mp.loanToken, abi: erc20Abi, functionName: "balanceOf", args: [acct.address] }) as Promise<bigint>,
  ]);
  const debt = mk[3] > BigInt(0) ? (pos[1] * mk[2] + mk[3] - BigInt(1)) / mk[3] : BigInt(0);
  console.log(`position: collateral ${formatUnits(pos[2], 18)} WETH, debt ${formatUnits(debt, 6)} USDC.e; wallet USDC.e ${formatUnits(usdc, 6)}; ETH left ${formatUnits(await pub.getBalance({ address: acct.address }), 18)}`);
  console.log(`market now: supplied ${formatUnits(mk[0], 6)}, borrowed ${formatUnits(mk[2], 6)} (utilization ${(Number(mk[2]) / Number(mk[0]) * 100).toFixed(1)}%)`);
}
main().catch((e) => { console.error("FAILED:", e.message); process.exit(1); });
