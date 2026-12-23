import { concat, encodeAbiParameters, getContractAddress, parseAbi, zeroHash, type Address, type Hex } from "viem";

// Spine's Multiply. Its PendleStrategy borrows, buys more PT through Pendle and deposits it, all in one call, and undoes that on exit.
// Each vault needs its own copy. The copy has no owner and keeps no money, and its address follows from the vault's controller, so it can be found for any vault.
const ROUTER = "0x888888888889758F76e7103c6CbF23ABbF58F946", MARKET_FACTORY = "0xA3cb62a49b66eB2536cf6F3C7AC82293784888A3";
export const DEPLOYER = "0x4e59b44847b379578588920cA78FbF26c0B4956C" as Address;
const swap = "(uint8 swapType, address extRouter, bytes extCalldata, bool needScale) swapData";
export const strategyAbi = parseAbi([
  `function openBorrowStrategy(uint32 maturity, uint16 rate, uint256 borrowAmount, address market, uint256 minPt, (address tokenIn, uint256 netTokenIn, address tokenMintSy, address pendleSwap, ${swap}) input, (uint256 guessMin, uint256 guessMax, uint256 guessOffchain, uint256 maxIteration, uint256 eps) guess, uint256 deadline) returns (uint256 totalDebt, uint256 totalPt)`,
  `function closeBorrowStrategy(uint32 maturity, uint16 rate, uint256 debtAmount, uint256 ptExitAmount, address market, (address tokenOut, uint256 minTokenOut, address tokenRedeemSy, address pendleSwap, ${swap}) output, uint256 maxTopUp, uint256 deadline) returns (uint256 tokenAmountOut)`,
  "error DeadlineExpired(uint256 deadline)",
  "error InsufficientRepay(uint256 assets, uint256 pendleNetTokenOut, uint256 maxTopUp)",
  "error InvalidMarket(address market)",
]);

/** The strategy's address for a controller, and the call that creates it. */
export async function strategyFor(controller: Address): Promise<{ address: Address; create: Hex }> {
  const { STRATEGY_CODE } = await import("./strategy-code");
  const init = concat([STRATEGY_CODE, encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "address[]" }], [ROUTER, controller, [MARKET_FACTORY]])]);
  return { address: getContractAddress({ opcode: "CREATE2", from: DEPLOYER, salt: zeroHash, bytecode: init }), create: concat([zeroHash, init]) };
}

// ---- Pendle ----
const API = "https://api-v2.pendle.finance/core";
export type PtMarket = { address: Address; expiry: number; implied: number };
/** Pendle's open markets on Monad, by PT. */
export async function ptMarkets(): Promise<Record<string, PtMarket>> {
  const r = await fetch(`${API}/v1/143/markets/active`);
  if (!r.ok) throw new Error(`Pendle ${r.status}`);
  const { markets } = (await r.json()) as { markets: { address: string; expiry: string; pt: string; details?: { impliedApy?: number } }[] };
  return Object.fromEntries(markets.map((m) => [m.pt.split("-")[1].toLowerCase(), { address: m.address as Address, expiry: Date.parse(m.expiry) / 1000, implied: m.details?.impliedApy ?? 0 }]));
}
type Swap = { swapType: string | number; extRouter: Address; extCalldata: Hex; needScale: boolean };
type Route = { contractParamInfo: { method: string; contractCallParamsName: string[]; contractCallParams: unknown[] }; outputs: { amount: string }[]; data?: { priceImpact?: number } };
export type Quote = { in: bigint; out: bigint; min: bigint; impact: number; params: Record<string, unknown> };
/** The best route for a swap that `strategy` will make. Buying asks for a route that can shrink, as the vault rounds loans down. */
export async function quote(kind: "buy" | "sell", strategy: Address, from: Address, to: Address, amount: bigint, slip: number): Promise<Quote> {
  const r = await fetch(`${API}/v2/sdk/143/convert?${new URLSearchParams({ receiver: strategy, slippage: String(slip / 10_000), tokensIn: from, amountsIn: String(amount), tokensOut: to, enableAggregator: "true", ...(kind === "buy" ? { needScale: "true" } : {}) })}`);
  if (!r.ok) throw new Error(r.status === 429 ? "Pendle is busy. Try again in a minute" : "Pendle has no price for this amount");
  const method = kind === "buy" ? "swapExactTokenForPt" : "swapExactPtForToken";
  const routes = (((await r.json()) as { routes?: Route[] }).routes ?? []).filter((x) => x.contractParamInfo.method === method);
  if (!routes.length) throw new Error("Pendle has no route for this swap");
  const best = routes.reduce((a, b) => (BigInt(b.outputs[0].amount) > BigInt(a.outputs[0].amount) ? b : a));
  const params = Object.fromEntries(best.contractParamInfo.contractCallParamsName.map((n, i) => [n, best.contractParamInfo.contractCallParams[i]]));
  const min = kind === "buy" ? (params.minPtOut as string) : (params.output as { minTokenOut: string }).minTokenOut;
  return { in: amount, out: BigInt(best.outputs[0].amount), min: BigInt(min), impact: Math.abs(best.data?.priceImpact ?? 0), params };
}
const swapData = (s: Swap) => ({ ...s, swapType: Number(s.swapType) });
export function buyArgs(q: Quote) {
  const i = q.params.input as { tokenIn: Address; netTokenIn: string; tokenMintSy: Address; pendleSwap: Address; swapData: Swap };
  const g = q.params.guessPtOut as Record<"guessMin" | "guessMax" | "guessOffchain" | "maxIteration" | "eps", string>;
  return {
    input: { tokenIn: i.tokenIn, netTokenIn: BigInt(i.netTokenIn), tokenMintSy: i.tokenMintSy, pendleSwap: i.pendleSwap, swapData: swapData(i.swapData) },
    guess: { guessMin: BigInt(g.guessMin), guessMax: BigInt(g.guessMax), guessOffchain: BigInt(g.guessOffchain), maxIteration: BigInt(g.maxIteration), eps: BigInt(g.eps) },
  };
}
export function sellArgs(q: Quote) {
  const o = q.params.output as { tokenOut: Address; minTokenOut: string; tokenRedeemSy: Address; pendleSwap: Address; swapData: Swap };
  return { tokenOut: o.tokenOut, minTokenOut: BigInt(o.minTokenOut), tokenRedeemSy: o.tokenRedeemSy, pendleSwap: o.pendleSwap, swapData: swapData(o.swapData) };
}
