import type { Address, Hex } from "viem";
import { zeroAddress } from "viem";
import { capId, collateralIdData, marketData, marketIdData, adapterIdData, morphoMarketId, type MarketParams } from "./ids";
import type { CapRow, MarketRow, TokenInfo, VaultSnapshot } from "./reader";
import type { MarketDetail } from "./user";

// Sample data so the Earn and Borrow pages can be previewed before a live vault exists.
// Nothing here is on chain; pages label it and never send transactions for it.

export const DEMO_VAULT = "0x00000000000000000000000000000000000de300" as Address;
const DEMO_ADAPTER = "0x00000000000000000000000000000000000de301" as Address;
const IRM = "0x00000000000000000000000000000000000de302" as Address;
const fakeAddr = (n: number) => `0x00000000000000000000000000000000000de${(0x400 + n).toString(16)}` as Address;

const USDC: TokenInfo = { address: fakeAddr(0), symbol: "USDC", decimals: 6 };
const COLL: { t: TokenInfo; price: number; lltv: number; supply: number; borrow: number; vault: number; cap: number }[] = [
  { t: { address: fakeAddr(1), symbol: "WBTC", decimals: 8 }, price: 94_250, lltv: 0.86, supply: 6_400_000, borrow: 5_690_000, vault: 4_100_000, cap: 6_000_000 },
  { t: { address: fakeAddr(2), symbol: "WETH", decimals: 18 }, price: 3_380, lltv: 0.86, supply: 4_900_000, borrow: 4_310_000, vault: 3_050_000, cap: 5_000_000 },
  { t: { address: fakeAddr(3), symbol: "XAUt", decimals: 6 }, price: 2_655, lltv: 0.77, supply: 1_800_000, borrow: 1_490_000, vault: 1_250_000, cap: 2_000_000 },
  { t: { address: fakeAddr(4), symbol: "USTB", decimals: 6 }, price: 10.72, lltv: 0.915, supply: 2_600_000, borrow: 2_260_000, vault: 1_900_000, cap: 3_000_000 },
];

const SPY = 31_536_000;
const big = (x: number, d: number) => BigInt(Math.round(x * 10 ** Math.min(d, 6))) * BigInt(10) ** BigInt(Math.max(0, d - 6));
const wad = (x: number) => BigInt(Math.round(x * 1e12)) * BigInt(1e6);

/** AdaptiveCurveIrm borrow APR at a utilization, from the rate at target. */
export function curveApr(u: number, rateAtTarget: number) {
  const target = 0.9;
  const err = u > target ? (u - target) / (1 - target) : (u - target) / target;
  const k = err < 0 ? 1 - 1 / 4 : 4 - 1;
  return (k * err + 1) * rateAtTarget;
}
const apy = (apr: number) => Math.expm1(apr);

type DemoMarket = { row: MarketRow; detail: MarketDetail };

function build(): { snap: VaultSnapshot; markets: DemoMarket[] } {
  const markets: DemoMarket[] = COLL.map((c, i) => {
    const params: MarketParams = { loanToken: USDC.address, collateralToken: c.t.address, oracle: fakeAddr(10 + i), irm: IRM, lltv: wad(c.lltv) };
    const id = morphoMarketId(params);
    const u = c.borrow / c.supply;
    const rat = [0.052, 0.047, 0.061, 0.043][i];
    const borrowApy = apy(curveApr(u, rat));
    const supplyApy = borrowApy * u;
    const oraclePrice = BigInt(Math.round(c.price * 1e6)) * BigInt(10) ** BigInt(36 + USDC.decimals - c.t.decimals - 6);
    const row: MarketRow = {
      id,
      params,
      loan: USDC,
      collateral: c.t,
      totalSupplyAssets: big(c.supply, 6),
      totalBorrowAssets: big(c.borrow, 6),
      fee: BigInt(0),
      utilization: u,
      borrowApy,
      supplyApy,
      rateAtTargetApr: rat,
      vaultSupply: big(c.vault, 6),
      capIdData: marketIdData(DEMO_ADAPTER, params),
    };
    const detail: MarketDetail = {
      id,
      params,
      loan: USDC,
      collateral: c.t,
      totalSupplyAssets: row.totalSupplyAssets,
      totalSupplyShares: row.totalSupplyAssets * BigInt(1e6),
      totalBorrowAssets: row.totalBorrowAssets,
      totalBorrowShares: row.totalBorrowAssets * BigInt(1e6),
      fee: BigInt(0),
      utilization: u,
      borrowApy,
      supplyApy,
      rateAtTargetApr: rat,
      oraclePrice,
      price: c.price,
      liquidity: row.totalSupplyAssets - row.totalBorrowAssets,
    };
    return { row, detail };
  });

  const idle = big(620_000, 6);
  const allocated = markets.reduce((s, m) => s + m.row.vaultSupply, BigInt(0));
  const totalAssets = allocated + idle;
  const caps: CapRow[] = [
    { id: capId(adapterIdData(DEMO_ADAPTER)), idData: adapterIdData(DEMO_ADAPTER), kind: "adapter", label: "Adapter", absoluteCap: big(20_000_000, 6), relativeCap: wad(1), allocation: allocated },
    ...markets.flatMap((m, i) => [
      { id: capId(collateralIdData(m.row.params.collateralToken)), idData: collateralIdData(m.row.params.collateralToken), kind: "collateral" as const, label: `Collateral ${m.row.collateral.symbol}`, absoluteCap: big(COLL[i].cap, 6), relativeCap: wad(1), allocation: m.row.vaultSupply },
      { id: capId(m.row.capIdData), idData: m.row.capIdData, kind: "market" as const, label: m.row.collateral.symbol, absoluteCap: big(COLL[i].cap, 6), relativeCap: wad(0.5), allocation: m.row.vaultSupply, market: m.row.params },
    ]),
  ];
  const tl = (name: string, days: number) => ({ name, selector: "0x00000000" as Hex, timelock: BigInt(days * 86400), abdicated: false });
  const snap: VaultSnapshot = {
    vault: DEMO_VAULT,
    name: "DACM USDC Prime",
    symbol: "dmUSDC",
    asset: USDC,
    owner: fakeAddr(20),
    curator: fakeAddr(21),
    totalAssets,
    totalSupply: (totalAssets * BigInt(10) ** BigInt(12) * BigInt(1000)) / BigInt(1031),
    sharePrice: BigInt(1_031_000),
    performanceFee: wad(0.1),
    performanceFeeRecipient: fakeAddr(22),
    managementFee: BigInt(0),
    managementFeeRecipient: zeroAddress,
    maxRate: wad(0.2) / BigInt(SPY),
    adapterRegistry: zeroAddress,
    liquidityAdapter: DEMO_ADAPTER,
    liquidityData: marketData(markets[0].row.params),
    gates: { receiveShares: zeroAddress, sendShares: zeroAddress, receiveAssets: zeroAddress, sendAssets: zeroAddress },
    adapters: [{ address: DEMO_ADAPTER, isBlue: true, realAssets: allocated, forceDeallocatePenalty: BigInt(0), timelocks: [] }],
    timelocks: [tl("increaseAbsoluteCap", 3), tl("increaseRelativeCap", 3), tl("setPerformanceFee", 7), tl("addAdapter", 7)],
    allocators: [],
    sentinels: [],
    caps,
    markets: markets.map((m) => m.row),
    pending: [],
    publicAllocator: { canPullFromIdle: true, penalty: BigInt(0), isAllocator: true },
    idle,
  };
  return { snap, markets };
}

let cache: ReturnType<typeof build> | undefined;
export const demo = () => (cache ??= build());
export const isDemoVault = (a?: string) => !!a && a.toLowerCase() === DEMO_VAULT.toLowerCase();
export const demoMarket = (id?: string) => demo().markets.find((m) => m.detail.id.toLowerCase() === id?.toLowerCase())?.detail;
