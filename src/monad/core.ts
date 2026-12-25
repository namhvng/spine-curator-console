import type { Abi, Address, Hex, PublicClient } from "viem";
import { decodeFunctionData, encodeAbiParameters, encodeFunctionData, erc20Abi, isAddressEqual, keccak256, parseAbi, toFunctionSelector, zeroAddress } from "viem";
import { monad } from "viem/chains";

// Spine's contracts on Monad mainnet, plus everything the /monad pages read from them.
// This folder is separate from the Morpho-on-RISE site in src/lib.

export const MONAD_RPC = process.env.NEXT_PUBLIC_MONAD_RPC || "https://rpc.monad.xyz";
const NO_MULTICALL = process.env.NEXT_PUBLIC_MONAD_NO_MULTICALL === "1";
export const chain = { ...monad, rpcUrls: { default: { http: [MONAD_RPC] } }, contracts: NO_MULTICALL ? ({} as typeof monad.contracts) : monad.contracts };
export const EXPLORER = "https://monadvision.com";
export const A = {
  factory: "0x4f03B5de1f55cCde817db39B687011c1D96Aab21",
  controllerFactory: "0x766907f58c99D4c0eEFaC6755f03A857fF0E7736",
  managers: "0x14363a1Ad9988878505d5DdEcEeB58cf07c1B95E",
  ausd: "0x00000000eFE302BEAA2b3e6e1b18d08D69a9012a",
  ausdFeed: "0xE20751C7B5867bCBef815ffc1b284c3f412a9e13",
  strusd: "0x683fb58ee77172626D5B49087DdAc71eF7825d20",
  strusdFeed: "0xb81131B6368b3F0a83af09dB4E39Ac23DA96C2Db",
  wmon: "0x3bd359C1119dA7Da1D913D1C4D2B7c461115433A",
  sharpbyteTori: "0x790e4f829fe865d432c4Ea83B8B15F8871415B6c",
} as const satisfies Record<string, Address>;

/**
 * Deposit assets offered when creating a vault, each with its standard Chainlink feed (8 decimals) on Monad.
 * Tokens: docs.monad.xyz, Tokens and Bridges. Feeds: Chainlink's Monad directory and monad-crypto/protocols.
 */
export const ASSETS: { address: Address; symbol: string; displayName: string; label: string; decimals: number; iconUrl: string; feed: Address }[] = [
  { address: A.ausd, symbol: "AUSD", displayName: "AUSD", label: "AUSD", decimals: 6, iconUrl: "https://assets.coingecko.com/coins/images/39284/standard/AUSD_1024px.png", feed: A.ausdFeed },
  { address: "0x754704Bc059F8C67012fEd69BC8A327a5aafb603", symbol: "USDC", displayName: "USDC", label: "USDC", decimals: 6, iconUrl: "/logos/usdc.png", feed: "0xf5F15f188AbCB0d165D1Edb7f37F7d6fA2fCebec" },
  { address: "0xEE8c0E9f1BFFb4Eb878d8f15f368A02a35481242", symbol: "WETH", displayName: "Wrapped Ether", label: "ETH", decimals: 18, iconUrl: "/logos/weth.png", feed: "0x1B1414782B859871781bA3E4B0979b9ca57A0A04" },
];

/** SharpByte's owner and curator addresses on its own Morpho vaults on Monad. A Spine vault owned by one of them shows as SharpByte's, and so do the vaults launched for them below. */
const SHARPBYTE = ["0x07A1eC352EF67BB5b8b75A7fF9540b27f9a53d71", "0x73fceD2CB2432ff354ab29E9dDc1FbDB203D8fDA"].map((a) => a.toLowerCase());
/** Launched for SharpByte. Shown on Earn for everyone, before Spine lists them. */
/** Spine's two test vaults, left out of Earn and Borrow for now. Still under Vaults, in Portfolio and at their own address. */
const HIDDEN = ["0x30cbe526417efa1badec491d3771dad717380913", "0x38cc0dae2c4305c16f3d702f9a0260599e14654f"];
/** Early vaults from the market test, replaced by newer ones or made twice. Left out of every list. Each still opens at its own address, and a wallet with money in one still sees it in Portfolio. */
const RETIRED = [
  "0xda536e1e32a80d195e3d58e0bc130ca2c25a40b1", "0xb7fc68aaa97cf52806636beedfcf72bf49667735", "0xc1ca20f3d04a4786a378770e9d0fcca5c0a84a29", "0x6dc60d12c2d0a0cc5df0396ca979a53d611235b4",
  "0x69e6a332a651ebcc14cb83cc9effd830f48a8112", "0x57b71c7a5f7246ee587582de074c62a4199aa97e", "0x23eff33719db91fbf96770525c361f4ba742772c",
];
/** Run by the team to test the market. Marked so nobody takes them for outside curators. */
const TESTS = ["0xd1a6274f8bacc8bbea87f9411a5ed569893917eb", "0xbffb2b3028c5cbf5322c8878d1426a110038a074", "0xecf3220e3d3319f3821291e3830c9797eef86e99", "0xb0c11095f9f9ebd30dd98c274abef3b5c44f2fb1"];
export const isTest = (a: string) => TESTS.includes(a.toLowerCase());
export const isRetired = (a: string) => RETIRED.includes(a.toLowerCase());
/** Every vault made from this moment on (December 22, 2026, 11:28 PM Pacific) is listed by itself. Older ones only if Spine or SHARPBYTE_VAULTS lists them. */
export const LIST_SINCE = 1_798_010_880;
export const isHidden = (a: string) => HIDDEN.includes(a.toLowerCase());
export const SHARPBYTE_VAULTS = ["0xCaEDa662C6180f6242191E911904a786d177372B"].map((a) => a.toLowerCase());
const curatorOf = (vault: string, listed: { name: string; logoUrl?: string } | undefined, owner?: string) =>
  /sharpbyte/i.test(listed?.name ?? "") || (!listed && (SHARPBYTE_VAULTS.includes(vault.toLowerCase()) || SHARPBYTE.includes(owner?.toLowerCase() ?? ""))) ? { name: "SharpByte", logoUrl: "/logos/sharpbyte.png" } : listed;

/** Fixed by the Spine app when it creates a vault: how old the deposit asset's price may be. */
export const DEBT_FEED_HEARTBEAT = 90_000;
export const MAX_DELAY_DEFAULT = 604_800;

const Z = BigInt(0);
const YEAR = BigInt(31_536_000);
const BPS = BigInt(10_000);

const timelockAbi = [
  "function submit(bytes data)",
  "function revoke(bytes data)",
  "function revoke(bytes data, address user)",
  "function timelock(bytes4 selector) view returns (uint256)",
  "function timelockWindow(bytes4 selector) view returns (uint256)",
  "function executableAt(bytes32 key) view returns (uint256)",
  "function expiresAt(bytes32 key) view returns (uint256)",
  "function increaseTimelock(bytes4 selector, uint256 newDuration)",
  "function decreaseTimelock(bytes4 selector, uint256 newDuration)",
  "function setTimelockWindow(bytes4 selector, uint256 newWindow)",
  "function maxDelay() view returns (uint256)",
  "function managerController() view returns (address)",
  "function owner() view returns (address)",
  "function transferOwnership(address newOwner)",
  "function pause()",
  "function unpause()",
  "function paused() view returns (bool)",
  "function mgtFee() view returns (uint16 feeBps, address vault)",
  "function setMgtFee((uint16 feeBps, address vault) feeInfo)",
  "error CannotChangeDurationOfThisTimelock()",
  "error DataNotTimelocked(bytes32 key)",
  "error NewDurationExceedsMaximumAllowedDelay(uint256 maxDelay, uint256 newDuration)",
  "error NewDurationMustBeGreater(uint256 currentDuration, uint256 newDuration)",
  "error NewDurationMustBeLess(uint256 currentDuration, uint256 newDuration)",
  "error NotManager(address caller)",
  "error OwnableInvalidOwner(address owner)",
  "error OwnableUnauthorizedAccount(address account)",
  "error TimelockAlreadySubmitted(bytes32 key)",
  "error TimelockExpired(uint256 expiresAt, uint256 currentTime)",
  "error TimelockNotReady(uint256 executableAt, uint256 currentTime)",
  "error EnforcedPause()",
  "error ExpectedPause()",
  "error ReentrancyGuardReentrantCall()",
  "error SafeERC20FailedOperation(address token)",
] as const;

export const vaultAbi = parseAbi([
  ...timelockAbi,
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function asset() view returns (address)",
  "function borrowController() view returns (address)",
  "function totalAssets() view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function totalAssetsInSubVaults(bool onlyActive) view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)",
  "function convertToAssets(uint256 shares) view returns (uint256)",
  "function convertToShares(uint256 assets) view returns (uint256)",
  "function maxDeposit(address receiver) view returns (uint256)",
  "function maxRedeem(address owner) view returns (uint256)",
  "function maxWithdraw(address owner) view returns (uint256)",
  "function depositCap() view returns (uint256)",
  "function perfFee() view returns (uint16 feeBps, address vault)",
  "function subVaultsLength() view returns (uint256)",
  "function subVaults(uint256 index) view returns (address vault, uint64 weight, bool active)",
  "function deposit(uint256 assets, address receiver) returns (uint256)",
  "function withdraw(uint256 assets, address receiver, address owner) returns (uint256)",
  "function redeem(uint256 shares, address receiver, address owner) returns (uint256)",
  "function setPerfFee((uint16 feeBps, address vault) newPerfFee)",
  "function setDepositCap(uint256 newDepositCap)",
  "function addSubVault((address vault, uint64 weight, bool active) newSubVault)",
  "function removeSubVault(address vaultAddress)",
  "function setSubVaultWeight(address vaultAddress, uint64 newWeight)",
  "function setSubVaultStatus(address vaultAddress, bool isActive)",
  "function withdrawRewardTokens(address rewardToken, uint256 amount, address to)",
  "error AssetMismatch(address expected, address actual)",
  "error CannotRemoveInactiveSubVault(address vault)",
  "error CannotWithdrawSubVaultAsset(address rewardToken)",
  "error CannotWithdrawUnderlyingAsset()",
  "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  "error ERC4626ExceededMaxDeposit(address receiver, uint256 assets, uint256 max)",
  "error ERC4626ExceededMaxRedeem(address owner, uint256 shares, uint256 max)",
  "error ERC4626ExceededMaxWithdraw(address owner, uint256 assets, uint256 max)",
  "error InsufficientSubVaultLiquidity(uint256 shortfall)",
  "error InvalidFeeBps(uint256 feeBps)",
  "error InvalidSubVault()",
  "error InvalidVault(address vault)",
  "error ResuppliedVaultAlreadyExists(address vault)",
  "error SameStatus(address vault, bool isActive)",
  "error SubVaultInactive(address vault)",
  "error SubVaultNotExists(uint256 index)",
  "error TooManySubVaults(uint256 maxSubVaults)",
  "error WeightMustBeGreaterThanZero()",
]);

export const controllerAbi = parseAbi([
  ...timelockAbi,
  "function totalDebt() view returns (uint256)",
  "function configCount() view returns (uint256)",
  "function borrowConfigs(uint256 index) view returns (address collateralToken, uint32 maturity, uint16 interestRate, uint16 earlyExitPenalty, uint32 gracePeriod, uint256 borrowLimit, uint256 borrowMinAmount, uint256 currentBorrowed)",
  "function collateralInfo(address token) view returns (uint16 lltv, uint16 ltv, uint16 softLltv, uint16 liqPenalty, uint256 borrowLimit, (address priceFeed, uint32 heartbeat) priceData)",
  "function collateralBalance(address user, address token) view returns (uint256)",
  "function positionCount(address account, address token) view returns (uint256)",
  "function positionsOf(address account, address token, uint256 index) view returns (uint32 maturity, uint16 interestRate, uint16 earlyExitPenalty, uint256 debtAmount)",
  "function debtTokenPriceFeed() view returns (address priceFeed, uint32 heartbeat)",
  "function earlyExitFeeVault() view returns (address)",
  "function softLiqDelay() view returns (uint256)",
  "function badDebtInfo() view returns (uint256 total, uint256 repaid)",
  "function depositCollateral(address borrower, address collateralToken, uint256 amount)",
  "function withdrawCollateral(address borrower, address collateralToken, uint256 amount)",
  "function brokerOf(address user) view returns (address)",
  "function setBroker(address broker)",
  "error InsufficientCollateralBalance()",
  "error NoPermission()",
  "function borrow(address borrower, address collateralToken, uint32 maturity, uint16 interestRate, uint256 assets, bytes callbackData) returns (uint256 debtAmount, bytes res)",
  "function repay(address borrower, address collateralToken, uint32 maturity, uint16 interestRate, uint256 debtAmount, bytes callbackData) returns (uint256 tokenAmountIn, bytes res)",
  "function addBorrowConfigs((address collateralToken, uint32 maturity, uint16 interestRate, uint16 earlyExitPenalty, uint32 gracePeriod, uint256 borrowLimit, uint256 borrowMinAmount)[] configs)",
  "function setBorrowConfig((address collateralToken, uint32 maturity, uint16 interestRate, uint16 earlyExitPenalty, uint32 gracePeriod, uint256 borrowLimit, uint256 borrowMinAmount) capParams)",
  "function removeBorrowConfig(address collateralToken, uint32 maturity, uint16 interestRate)",
  "function setCollateral(address collateralToken, (uint16 lltv, uint16 ltv, uint16 softLltv, uint16 liqPenalty, uint256 borrowLimit, (address priceFeed, uint32 heartbeat) priceData) data)",
  "function disableCollateral(address collateralToken)",
  "function setDebtTokenPriceFeed((address priceFeed, uint32 heartbeat) priceData)",
  "function setSoftLiqDelay(uint256 newDelay)",
  "function setEarlyExitFeeVault(address vault)",
  "function healthFactor(address borrower, address collateralToken) view returns (uint256)",
  "function getSoftLiqOrdSlots(address borrower, address col) view returns (bytes32[] current, bytes32[] next, uint256 nextActivatesAt)",
  "function liquidate(address borrower, address collateralToken, uint32 maturity, uint16 interestRate, uint256 maxAmountIn) returns (uint256 tokenAmountIn)",
  "function softLiquidate(address borrower, address collateralToken, uint256 maxAmountIn) returns (uint256 tokenAmountIn)",
  "error AlreadyHardLiquidatable()",
  "error HealthFactorAboveLiquidationThreshold()",
  "error NoPositionFoundToLiquidate()",
  "error NoSoftLiquidationOrderSet()",
  "error PositionNotExpired()",
  "error AmountMustBeGreaterThanZero()",
  "error BorrowConfigExists()",
  "error BorrowConfigNotFound()",
  "error CannotRemoveConfigWithActiveBorrows()",
  "error CollateralTokenAlreadyActive()",
  "error CollateralTokenNotSupported()",
  "error ExceedBorrowLimit()",
  "error InsufficientCollateralBalance()",
  "error InvalidDebtTokenPriceFeed()",
  "error InvalidEarlyExitPenalty()",
  "error InvalidExitFeeBps()",
  "error InvalidFeeVault()",
  "error InvalidLTV()",
  "error InvalidLiquidationFee()",
  "error InvalidPriceFeed()",
  "error NoPermission()",
  "error PositionAlreadyMatured()",
  "error PriceFeedIsStale(address priceFeed, uint256 updatedAt, uint256 currentTime)",
  "error ReachCollateralRisk()",
  "error RenounceOwnershipDisabled()",
  "error RepayAmountExceedsDebt()",
  "error TokenNotExists()",
  "error TooManyBorrowConfigs()",
  "error TooManyPositions()",
]);

export const factoryAbi = parseAbi([
  "function createSpineVault(address owner, address asset, string name, string symbol, (address priceFeed, uint32 heartbeat) debtTokenPriceFeed, uint256 maxDelay) returns (address)",
  "function managerController() view returns (address)",
  "event SpineVaultCreated(address indexed spineVaultAddress)",
]);
export const feedAbi = parseAbi([
  "function decimals() view returns (uint8)",
  "function description() view returns (string)",
  "function latestRoundData() view returns (uint80, int256 answer, uint256, uint256 updatedAt, uint80)",
]);
export const managerAbi = parseAbi(["function isManager(address account) view returns (bool)", "function owner() view returns (address)"]);
export const gateAbi = parseAbi(["function canReceiveShares(address) view returns (bool)", "function canSendAssets(address) view returns (bool)", "function canSendShares(address) view returns (bool)", "function canReceiveAssets(address) view returns (bool)"]);
/**
 * Aave's lending pool on Monad, reached through Aave's own ERC-4626 wrapper (from the Aave address book).
 * Spine needs the wrapper: the plain aToken is not an ERC-4626 vault.
 */
export const AAVE = {
  logo: "/logos/aave.svg", pool: "0x69a5F9AD4f96ebf0a0C792dD42a01cC5C0102fef" as Address,
  markets: [{ address: "0x9e1AcC5BFbf34e2E579763cE14042d957719fE76" as Address, name: "Wrapped Aave Monad AUSD", asset: A.ausd as Address, aToken: "0xdeBFeDF35faEd5d1664E553545e144C02227A2Ec" as Address }],
};
export const isAave = (a: string) => AAVE.markets.some((m) => m.address.toLowerCase() === a.toLowerCase());
export const aavePoolAbi = parseAbi(["function getReserveData(address asset) view returns ((uint256 configuration, uint128 liquidityIndex, uint128 currentLiquidityRate, uint128 variableBorrowIndex, uint128 currentVariableBorrowRate, uint128 currentStableBorrowRate, uint40 lastUpdateTimestamp, uint16 id, address aTokenAddress, address stableDebtTokenAddress, address variableDebtTokenAddress, address interestRateStrategyAddress, uint128 accruedToTreasury, uint128 unbacked, uint128 isolationModeTotalDebt))"]);
/** Euler lending pools name themselves "EVK Vault eAUSD-16". */
export const isEuler = (name?: string) => /^EVK Vault /.test(name ?? "");
export const eulerAbi = parseAbi(["function interestRate() view returns (uint256)", "function interestFee() view returns (uint16)", "function totalBorrows() view returns (uint256)", "function totalAssets() view returns (uint256)"]);
/** What Euler lenders earn a year, as a share: the per-second borrow rate, on the part that is lent out, less Euler's cut. */
export function eulerYield([rate, fee, borrows, assets]: (bigint | number | undefined)[]) {
  if (rate === undefined || fee === undefined || borrows === undefined || !assets) return undefined;
  return Math.expm1((Number(rate) / 1e27) * 31_536_000 * (Number(borrows) / Number(assets)) * (1 - Number(fee) / 1e4));
}
/**
 * Suggested collateral, set up like its Morpho market on Monad: same liquidation LTV, and the penalty Morpho's formula gives for it.
 * Morpho has no max or soft LTV, so those two are ours: 5.5 and 2.5 points under for the 91.5% markets, 6 and 3 for the 86% ones. PT-strUSD is stricter than Morpho on purpose.
 * `feed` must return the token's price in USD through latestRoundData. Spine's contract does not check that, so only add a token whose feed has been checked by hand.
 */
export type Preset = { address: Address; symbol: string; displayName: string; decimals: number; iconUrl: string; lltv: number; ltv: number; soft: number; pen: number; market?: string; feed: { address: Address; heartBeat: number }; note?: string };
const LOGO = "https://cdn.morpho.org/assets/logos/";
const [HIGH, LOW] = [{ lltv: 91.5, ltv: 86, soft: 89, pen: 2.62 }, { lltv: 86, ltv: 80, soft: 83, pen: 4.38 }];
export const PRESETS: Preset[] = [
  { address: "0x683fb58ee77172626D5B49087DdAc71eF7825d20", symbol: "strUSD", displayName: "Staked trUSD", decimals: 18, iconUrl: `${LOGO}strusd.svg`, ...LOW, market: "0x58532a6ef16789d5e93f6728e1f53db9ee9a1e4163059c9515684d10b49af464", feed: { address: "0xb81131B6368b3F0a83af09dB4E39Ac23DA96C2Db", heartBeat: 23760 } },
  { address: "0x5855e6B9b3cD6960FA3E751A87353c3e40401b9B", symbol: "siUSD", displayName: "InfiniFi Staked USD", decimals: 18, iconUrl: `${LOGO}siusd.svg`, ...HIGH, market: "0x8fa5d51aeab15e8ae42544e52d6dc0a2b0a23d1f360cb243fdc054a82cfd31d3", feed: { address: "0x8b1920ceBdd39ADd3C351B02543527147cCFBb92", heartBeat: 3600 } },
  { address: "0xdbC05Cfa3c359654704c81c3498874E2df8a7AF4", symbol: "PT-siUSD-7JAN2027", displayName: "PT Staked infiniFi USD", decimals: 18, iconUrl: `${LOGO}pt-siusd.svg`, ...HIGH, market: "0xe9eeaf0885c769d73ae68e3c3fe2c214b7d210ec0ac318ede65d0d174044e9d7", feed: { address: "0xc37F749Cace3d41Ead5a1B72474e477Fa8687dFa", heartBeat: 31680 }, note: "Matures Jan 7, 2027. The feed counts iUSD as $1, so it would miss iUSD losing its peg." },
  { address: "0x103222f020e98Bba0AD9809A011FDF8e6F067496", symbol: "earnAUSD", displayName: "earnAUSD", decimals: 6, iconUrl: `${LOGO}earnausd.svg`, ...HIGH, market: "0xc4504d2bf84ff1f6ff015afe00086226425dd5a626e096283504154a71821ec1", feed: { address: "0xf43D69D8e46B8fD2EB8940283657750BB3d88Cb0", heartBeat: 90000 }, note: "The feed is the vault's own share price and always looks fresh, so a stale price would not be caught." },
  { address: "0x49a27506a607658956aFb03eCbBf803A7075eA83", symbol: "PT-strUSD-4FEB2027", displayName: "PT Staked trUSD", decimals: 18, iconUrl: `${LOGO}pt-strusd.svg`, lltv: 88, ltv: 80, soft: 85, pen: 3.73, market: "0x02f034dab8d4de644eb4b38407b61b519266b6442cc63f13e6b8352c30d5a71d", feed: { address: "0x281e1699558157572FFA68685339FB5ffBD25310", heartBeat: 23760 }, note: "Matures Feb 4, 2027. Set below Morpho's 91.5%, because this feed uses Pendle's 30-minute average market price." },
];
/** Merkl's distributor on Monad. Only the earner, or an operator it approved, can claim. address(0) as operator means anyone. */
export const MERKL = "0x3Ef3D8bA38EBe18DB133cEc108f4D14CE00Dd9Ae" as Address;
export const merklAbi = parseAbi([
  "function operators(address user, address operator) view returns (uint256)",
  "function claim(address[] users, address[] tokens, uint256[] amounts, bytes32[][] proofs)",
  "function token() view returns (address)",
]);
export type Owed = { token: Address; symbol: string; decimals: number; amount: string; claimed: string; pending: string; proofs: `0x${string}`[] };
export type MorphoVault = { address: Address; name: string; symbol: string; total: string; withdrawable: string; apy: number | null };
const safeAbi = parseAbi(["function getThreshold() view returns (uint256)", "function getOwners() view returns (address[])"]);
/** "3 of 5" when the address is a Safe. */
export async function readSafes(client: PublicClient, addrs: Address[]): Promise<Record<string, string>> {
  const r = await many(client, addrs.flatMap((address) => ["getThreshold", "getOwners"].map((functionName) => ({ address, abi: safeAbi, functionName }))));
  return Object.fromEntries(addrs.flatMap((a, i) => (r[i * 2] && r[i * 2 + 1]?.length ? [[a.toLowerCase(), `${r[i * 2]} of ${r[i * 2 + 1].length}`]] : [])));
}

// ---- types ----
export type Token = { address: Address; symbol: string; name: string; decimals: number; icon?: string };
export type Feed = { address: Address; heartbeat: number; price?: number; updatedAt?: number; description?: string };
export type Collateral = { token: Token; lltv: number; ltv: number; softLltv: number; liqPenalty: number; borrowLimit: bigint; feed: Feed };
export type Offer = { collateral: Address; maturity: number; rate: number; earlyExit: number; grace: number; limit: bigint; min: bigint; borrowed: bigint };
export type Market = { key: string; collateral: Collateral; maturity: number; offers: Offer[] };
export type SubVault = { address: Address; name: string; symbol: string; weight: number; active: boolean; assets: bigint; liquidity?: bigint; apy?: number; provider?: string; logo?: string; url?: string };
export type Which = "vault" | "controller";
export type Position = { collateral: Address; maturity: number; rate: number; earlyExit: number; debt: bigint };
export type Backend = {
  vaults: { address: Address; name: string; symbol: string; listed?: boolean; curator?: { name: string; logoUrl?: string; websiteUrl?: string } }[];
  subVaults: { address: Address; name: string; debtAddress?: Address; apy?: number; url?: string; provider?: { key?: string; name?: string; logoUrl?: string } }[];
  tokens: { address: Address; symbol: string; displayName: string; iconUrl?: string; decimals: number }[];
};
export type Vault = {
  address: Address;
  controller: Address;
  name: string;
  symbol: string;
  decimals: number;
  asset: Token;
  curator?: { name: string; logoUrl?: string };
  listed: boolean;
  owner: Address;
  controllerOwner: Address;
  ownerIsContract: boolean;
  managers: Address;
  totalAssets: bigint;
  totalSupply: bigint;
  sharePrice: number;
  totalDebt: bigint;
  available: bigint;
  depositCap: bigint;
  maxDeposit: bigint;
  perfFee: { bps: number; to: Address };
  mgtFee: { bps: number; to: Address };
  ctrlMgtFee: { bps: number; to: Address };
  earlyExitTo: Address;
  softLiqDelay: number;
  maxDelay: number;
  paused: boolean;
  controllerPaused: boolean;
  badDebt: bigint;
  debtFeed: Feed;
  subVaults: SubVault[];
  collaterals: Collateral[];
  markets: Market[];
  /** seconds, by `${which}:${functionName}` */
  delays: Record<string, number>;
  windows: Record<string, number>;
  readAt: number;
};

// ---- timelocks ----
export type LockGroup = "Fees" | "Risk" | "Offers" | "Governance";
export const LOCKS: { which: Which; fn: string; label: string; group: LockGroup; suggested: number }[] = [
  { which: "vault", fn: "setPerfFee", label: "Performance fee", group: "Fees", suggested: 604800 },
  { which: "vault", fn: "setMgtFee", label: "Management fee", group: "Fees", suggested: 604800 },
  { which: "controller", fn: "setMgtFee", label: "Management fee (controller)", group: "Fees", suggested: 604800 },
  { which: "controller", fn: "setEarlyExitFeeVault", label: "Early exit fee receiver", group: "Fees", suggested: 604800 },
  { which: "vault", fn: "setDepositCap", label: "Deposit cap", group: "Risk", suggested: 0 },
  { which: "vault", fn: "addSubVault", label: "Add destination", group: "Risk", suggested: 259200 },
  { which: "vault", fn: "setSubVaultWeight", label: "Destination weight", group: "Risk", suggested: 0 },
  { which: "vault", fn: "setSubVaultStatus", label: "Destination on or off", group: "Risk", suggested: 0 },
  { which: "vault", fn: "removeSubVault", label: "Remove destination", group: "Risk", suggested: 0 },
  { which: "vault", fn: "withdrawRewardTokens", label: "Withdraw reward tokens", group: "Risk", suggested: 0 },
  { which: "controller", fn: "setCollateral", label: "Collateral rules", group: "Risk", suggested: 259200 },
  { which: "controller", fn: "disableCollateral", label: "Disable collateral", group: "Risk", suggested: 0 },
  { which: "controller", fn: "setDebtTokenPriceFeed", label: "Deposit asset price feed", group: "Risk", suggested: 259200 },
  { which: "controller", fn: "setSoftLiqDelay", label: "Soft liquidation delay", group: "Risk", suggested: 0 },
  { which: "controller", fn: "addBorrowConfigs", label: "Add offers", group: "Offers", suggested: 3600 },
  { which: "controller", fn: "setBorrowConfig", label: "Change an offer", group: "Offers", suggested: 3600 },
  { which: "controller", fn: "removeBorrowConfig", label: "Remove an offer", group: "Offers", suggested: 0 },
  { which: "vault", fn: "transferOwnership", label: "Vault ownership", group: "Governance", suggested: 604800 },
  { which: "controller", fn: "transferOwnership", label: "Controller ownership", group: "Governance", suggested: 604800 },
  { which: "vault", fn: "increaseTimelock", label: "Raise a delay (vault)", group: "Governance", suggested: 0 },
  { which: "controller", fn: "increaseTimelock", label: "Raise a delay (controller)", group: "Governance", suggested: 0 },
  { which: "vault", fn: "setTimelockWindow", label: "Execution window (vault)", group: "Governance", suggested: 0 },
  { which: "controller", fn: "setTimelockWindow", label: "Execution window (controller)", group: "Governance", suggested: 0 },
];
export const abiOf = (w: Which): Abi => (w === "vault" ? vaultAbi : controllerAbi) as Abi;
export const selectorOf = (w: Which, fn: string): Hex => {
  const item = abiOf(w).find((x) => x.type === "function" && x.name === fn);
  if (!item || item.type !== "function") throw new Error(`Unknown function ${fn}`);
  return toFunctionSelector(item);
};
export const encode = (w: Which, fn: string, args: readonly unknown[]): Hex => encodeFunctionData({ abi: abiOf(w), functionName: fn, args });

export type Call = { to: Address; data: Hex; label: string; note?: string; which?: Which; inner?: Hex };
/**
 * The transaction a setting change needs: the call itself when it has no delay, otherwise
 * `submit(call)`. decreaseTimelock waits out the delay of the function it lowers.
 */
export function changeCall(v: Vault, which: Which, fn: string, args: readonly unknown[], label: string): Call {
  const data = encode(which, fn, args);
  const to = which === "vault" ? v.address : v.controller;
  const delay = delayFor(v, which, fn, args);
  if (!delay) return { to, data, label, which };
  return { to, data: encodeFunctionData({ abi: abiOf(which), functionName: "submit", args: [data] }), label: `Submit: ${label}`, note: `Can be executed after ${span(delay)}`, which, inner: data };
}
export function delayFor(v: Vault, which: Which, fn: string, args: readonly unknown[]): number {
  if (fn !== "decreaseTimelock") return v.delays[`${which}:${fn}`] ?? 0;
  const target = LOCKS.find((l) => l.which === which && selectorOf(which, l.fn) === args[0]);
  return target ? (v.delays[`${which}:${target.fn}`] ?? 0) : 0;
}
/** Pending changes are stored under keccak256(abi.encode(data, submitter)). */
export const lockKey = (data: Hex, by: Address): Hex => keccak256(encodeAbiParameters([{ type: "bytes" }, { type: "address" }], [data, by]));

export function describeCall(which: Which, data: Hex, v?: Vault): { fn: string; title: string; detail: string } {
  try {
    const d = decodeFunctionData({ abi: abiOf(which), data });
    const lock = LOCKS.find((l) => l.which === which && l.fn === d.functionName);
    const sel = (h: unknown) => LOCKS.find((l) => l.which === which && selectorOf(which, l.fn) === h)?.label ?? String(h);
    const amt = (x: unknown) => (v ? `${units(x as bigint, v.asset.decimals).toLocaleString("en-US")} ${v.asset.symbol}` : String(x));
    const a = d.args as unknown as Record<string, unknown>[] & unknown[];
    let detail = "";
    if (d.functionName === "setTimelockWindow") detail = `${sel(a[0])} → ${Number(a[1]) ? span(Number(a[1])) : "never expires"}`;
    else if (d.functionName === "setDebtTokenPriceFeed") detail = `${short(String(a[0].priceFeed))}, price at most ${span(Number(a[0].heartbeat))} old`;
    else if (/Timelock$/.test(d.functionName)) detail = `${sel(a[0])} → ${span(Number(a[1]))}`;
    else if (/Fee$/.test(d.functionName)) detail = `${Number(a[0].feeBps) / 100}% to ${short(a[0].vault as string)}`;
    else if (d.functionName === "setDepositCap") detail = amt(a[0]);
    else if (d.functionName === "setBorrowConfig") detail = `${Number(a[0].interestRate) / 100}% offer, limit ${amt(a[0].borrowLimit)}`;
    else if (d.functionName === "addBorrowConfigs") detail = (a[0] as unknown as Record<string, unknown>[]).map((c) => `${Number(c.interestRate) / 100}%: ${amt(c.borrowLimit)}`).join(", ");
    else if (d.functionName === "setCollateral") {
      const c = a[1] as Record<string, unknown>;
      detail = `${short(String(a[0]))}: max ${Number(c.ltv) / 100}%, soft ${Number(c.softLltv) / 100}%, liquidation ${Number(c.lltv) / 100}%`;
    } else if (d.functionName === "addSubVault") detail = `${short(String(a[0].vault))}, weight ${a[0].weight}`;
    else detail = a.map((x) => (typeof x === "string" ? short(x) : typeof x === "object" ? "" : String(x))).filter(Boolean).join(", ");
    return { fn: d.functionName, title: lock?.label ?? d.functionName, detail };
  } catch {
    return { fn: "unknown", title: "Unknown change", detail: data.slice(0, 10) };
  }
}

// ---- maths ----
export const units = (x: bigint, d: number) => Number(x) / 10 ** d;
export const short = (a?: string) => (a && a.startsWith("0x") && a.length === 42 ? `${a.slice(0, 6)}…${a.slice(-4)}` : (a ?? "—"));
export const span = (s: number): string => {
  if (!s) return "No delay";
  const f = (n: number, u: string) => `${+n.toFixed(1)} ${u}${+n.toFixed(1) === 1 ? "" : "s"}`;
  return s >= 86400 && (s % 86400 === 0 || s >= 172800) ? f(s / 86400, "day") : s >= 3600 ? f(s / 3600, "hour") : s >= 60 ? f(s / 60, "minute") : f(s, "second");
};
const left = (maturity: number, now: number) => BigInt(Math.max(0, maturity - now));
/** Owed at maturity for `principal` borrowed now, rounded up. */
export const owedAtMaturity = (principal: bigint, rate: number, maturity: number, now: number) => {
  const d = BPS * YEAR;
  return (principal * (d + BigInt(rate) * left(maturity, now)) + d - BigInt(1)) / d;
};
/** What `debt` (owed at maturity) costs to repay today, rounded up. */
export const presentValue = (debt: bigint, rate: number, maturity: number, now: number) => {
  const d = BPS * YEAR;
  const q = d + BigInt(Math.max(0, rate)) * left(maturity, now);
  return (debt * d + q - BigInt(1)) / q;
};
/** Most principal that fits in an offer's remaining room (limits count the amount owed at maturity). */
export const roomFor = (o: Offer, now: number) => {
  const room = o.limit > o.borrowed ? o.limit - o.borrowed : Z;
  const d = BPS * YEAR;
  return (room * d) / (d + BigInt(o.rate) * left(o.maturity, now));
};
/** Fills the cheapest offers first. */
export function splitBorrow(offers: Offer[], want: bigint, now: number): { parts: { offer: Offer; amount: bigint }[]; short: bigint } {
  let rest = want;
  const parts: { offer: Offer; amount: bigint }[] = [];
  for (const o of [...offers].sort((a, b) => a.rate - b.rate)) {
    if (rest <= Z) break;
    const room = roomFor(o, now);
    const take = room < rest ? room : rest;
    if (take <= Z || take < o.min) continue;
    parts.push({ offer: o, amount: take });
    rest -= take;
  }
  return { parts, short: rest > Z ? rest : Z };
}
export const minOf = (...xs: bigint[]) => xs.reduce((a, b) => (b < a ? b : a));

// ---- reads ----
type Q = { address: Address; abi: Abi | readonly unknown[]; functionName: string; args?: readonly unknown[] };
/* eslint-disable @typescript-eslint/no-explicit-any */
// One request per call to `many`: viem would otherwise cut it into 1 kB pieces, and the public node limits requests per second.
// viem adds CallExecutionError only when the request itself failed, not when a contract inside it said no.
const unanswered = (x: any) => x.status === "failure" && Boolean(x.error?.walk?.((e: any) => e?.name === "CallExecutionError"));
export async function many(client: PublicClient, qs: Q[]): Promise<any[]> {
  if (!qs.length) return [];
  if (NO_MULTICALL) return Promise.all(qs.map((q) => client.readContract(q as any).catch(() => undefined)));
  let r: readonly any[] = await client.multicall({ contracts: qs as any, allowFailure: true, batchSize: 100_000 });
  // A contract saying no is an answer. The node refusing or timing out is not, so ask again rather than pass it on as empty.
  for (let i = 0; r.some(unanswered); i++) {
    if (i === 4) throw new Error("Monad's node is busy");
    await new Promise((ok) => setTimeout(ok, 700 * (i + 1)));
    r = await client.multicall({ contracts: qs as any, allowFailure: true, batchSize: 100_000 });
  }
  return r.map((x: any) => (x.status === "success" ? x.result : undefined));
}

export async function readFeeds(client: PublicClient, feeds: { address: Address; heartbeat: number }[]): Promise<Feed[]> {
  const r = await many(client, feeds.flatMap((f) => ["decimals", "latestRoundData", "description"].map((functionName) => ({ address: f.address, abi: feedAbi, functionName }))));
  return feeds.map((f, i) => {
    const [dec, round, description] = r.slice(i * 3, i * 3 + 3);
    return { ...f, description, price: round && dec !== undefined ? Number(round[1]) / 10 ** Number(dec) : undefined, updatedAt: round ? Number(round[3]) : undefined };
  });
}
export const feedStale = (f: Feed, now: number) => !f.updatedAt || now - f.updatedAt > f.heartbeat;

export async function readTokens(client: PublicClient, addrs: Address[], backend?: Backend): Promise<Record<string, Token>> {
  const list = [...new Set(addrs.map((a) => a.toLowerCase()))] as Address[];
  const r = await many(client, list.flatMap((address) => ["symbol", "name", "decimals"].map((functionName) => ({ address, abi: erc20Abi, functionName }))));
  return Object.fromEntries(
    list.map((address, i) => {
      const b = backend?.tokens.find((t) => t.address.toLowerCase() === address);
      const [symbol, name, decimals] = r.slice(i * 3, i * 3 + 3);
      return [address, { address, symbol: symbol ?? b?.symbol ?? "?", name: name ?? b?.displayName ?? "", decimals: Number(decimals ?? b?.decimals ?? 18), icon: b?.iconUrl }];
    }),
  );
}

export async function readVault(client: PublicClient, address: Address, backend: Backend, extraCollaterals: Address[] = [], findCollaterals?: (controller: Address) => Promise<Address[]>): Promise<Vault> {
  const V = (functionName: string, args?: readonly unknown[]): Q => ({ address, abi: vaultAbi, functionName, args });
  // Three trips to the chain. First: everything the vault itself knows.
  const SUBS = 5, CFGS = 20, guess = BigInt(10) ** BigInt(18), S = (i: number) => V("subVaults", [BigInt(i)]);
  const lockQs = (which: Which, to: typeof V) => LOCKS.filter((l) => l.which === which).flatMap((l) => ["timelock", "timelockWindow"].map((f) => to(f, [selectorOf(l.which, l.fn)])));
  const vHead = ["name", "symbol", "decimals", "asset", "borrowController", "owner", "managerController", "totalAssets", "totalSupply", "depositCap", "perfFee", "mgtFee", "maxDelay", "paused", "subVaultsLength"].map((f) => V(f)).concat(V("convertToAssets", [guess]), V("maxDeposit", [zeroAddress]));
  const vLocks = lockQs("vault", V);
  const base = await many(client, [...vHead, ...vLocks, ...Array.from({ length: SUBS }, (_, i) => S(i))]);
  const [name, symbol, decimals, asset, controller, owner, managers, totalAssets, totalSupply, depositCap, perfFee, mgtFee, maxDelay, paused, subN, perGuess, maxDeposit] = base;
  if (!asset || !controller || isAddressEqual(controller, zeroAddress)) throw new Error("This address is not a Spine vault on Monad");
  const C = (functionName: string, args?: readonly unknown[]): Q => ({ address: controller, abi: controllerAbi, functionName, args });
  const nSub = Number(subN ?? Z), at1 = vHead.length + vLocks.length;
  const subs = [...base.slice(at1, at1 + Math.min(nSub, SUBS)), ...(await many(client, Array.from({ length: Math.max(0, nSub - SUBS) }, (_, i) => S(i + SUBS))))].filter(Boolean) as [Address, bigint, boolean][];

  // Second: the controller, the destinations and every token we know. The controller cannot list its collateral, so each is asked about.
  const O = (i: number) => C("borrowConfigs", [BigInt(i)]), I = (c: string) => C("collateralInfo", [c]);
  const known = [...new Set([...extraCollaterals, ...backend.tokens.map((t) => t.address)].map((a) => a.toLowerCase()))].filter((a) => a !== asset.toLowerCase());
  const cHead = ["owner", "totalDebt", "configCount", "mgtFee", "earlyExitFeeVault", "softLiqDelay", "paused", "badDebtInfo", "debtTokenPriceFeed"].map((f) => C(f));
  const cLocks = lockQs("controller", C);
  const subQs = subs.flatMap(([s]) => [
    { address: s, abi: vaultAbi, functionName: "name" },
    { address: s, abi: vaultAbi, functionName: "symbol" },
    { address: s, abi: vaultAbi, functionName: "balanceOf", args: [address] },
    { address: s, abi: vaultAbi, functionName: "maxWithdraw", args: [address] },
  ]);
  const [r, found, code, tokens, perShare] = await Promise.all([
    many(client, [...cHead, ...cLocks, ...Array.from({ length: CFGS }, (_, i) => O(i)), ...known.map(I), ...subQs]),
    findCollaterals?.(controller) ?? [],
    owner ? client.getCode({ address: owner }).catch(() => undefined) : undefined,
    readTokens(client, [asset, ...known], backend),
    Number(decimals) === 18 ? perGuess : many(client, [V("convertToAssets", [BigInt(10) ** BigInt(decimals)])]).then((x) => x[0]),
  ]);
  const [cOwner, totalDebt, cfgN, cMgt, exitTo, softDelay, cPaused, badDebt, debtFeed] = r;
  let at = cHead.length;
  const next = (n: number) => r.slice(at, (at += n));
  const locks = { vault: base.slice(vHead.length, at1), controller: next(cLocks.length) } as Record<Which, any[]>;
  const delays: Record<string, number> = {};
  const windows: Record<string, number> = {};
  for (const which of ["vault", "controller"] as Which[])
    LOCKS.filter((l) => l.which === which).forEach((l, i) => {
      delays[`${which}:${l.fn}`] = Number(locks[which][i * 2] ?? Z);
      windows[`${which}:${l.fn}`] = Number(locks[which][i * 2 + 1] ?? Z);
    });
  const nCfg = Number(cfgN ?? Z), cfgs = next(CFGS).slice(0, nCfg), infos = next(known.length), subInfo = next(subQs.length);
  if (nCfg > CFGS) cfgs.push(...(await many(client, Array.from({ length: nCfg - CFGS }, (_, i) => O(i + CFGS)))));
  const offers: Offer[] = cfgs.filter(Boolean).map((c: any) => ({ collateral: c[0], maturity: Number(c[1]), rate: Number(c[2]), earlyExit: Number(c[3]), grace: Number(c[4]), limit: c[5], min: c[6], borrowed: c[7] }));
  const late = [...new Set([...offers.map((o) => o.collateral), ...found].map((a) => a.toLowerCase()))].filter((a) => a !== asset.toLowerCase() && !known.includes(a));
  if (late.length) {
    const [i, t] = await Promise.all([many(client, late.map(I)), readTokens(client, late as Address[], backend)]);
    infos.push(...i);
    Object.assign(tokens, t);
  }
  const live = ([...known, ...late] as Address[]).map((c, i) => ({ c, x: infos[i] as any })).filter(({ c, x }) => x && (Number(x[1]) > 0 || offers.some((o) => o.collateral.toLowerCase() === c)));

  // Third: prices, and what the destination shares are worth.
  const [feeds, held] = await Promise.all([
    readFeeds(client, [{ address: debtFeed?.[0] ?? zeroAddress, heartbeat: Number(debtFeed?.[1] ?? 0) }, ...live.map((l) => ({ address: l.x[5].priceFeed as Address, heartbeat: Number(l.x[5].heartbeat) }))]),
    many(client, subs.map(([s], i) => ({ address: s, abi: vaultAbi, functionName: "convertToAssets", args: [subInfo[i * 4 + 2] ?? Z] }))),
  ]);
  const collaterals: Collateral[] = live.map(({ c, x }, i) => ({ token: tokens[c], lltv: Number(x[0]), ltv: Number(x[1]), softLltv: Number(x[2]), liqPenalty: Number(x[3]), borrowLimit: x[4], feed: feeds[i + 1] }));
  const markets = new Map<string, Market>();
  for (const o of offers) {
    const collateral = collaterals.find((c) => c.token.address.toLowerCase() === o.collateral.toLowerCase());
    if (!collateral) continue;
    const key = `${o.collateral.toLowerCase()}-${o.maturity}`;
    if (!markets.has(key)) markets.set(key, { key, collateral, maturity: o.maturity, offers: [] });
    markets.get(key)!.offers.push(o);
  }
  const b = backend.vaults.find((x) => x.address.toLowerCase() === address.toLowerCase());
  const fee = (f: any) => ({ bps: Number(f?.[0] ?? 0), to: (f?.[1] ?? zeroAddress) as Address });
  const ta = (totalAssets ?? Z) as bigint, td = (totalDebt ?? Z) as bigint;
  return {
    address, controller, name, symbol, decimals: Number(decimals), asset: tokens[asset.toLowerCase()], curator: curatorOf(address, b?.curator, owner), listed: Boolean(b && b.listed !== false),
    owner, controllerOwner: cOwner, ownerIsContract: Boolean(code && code !== "0x" && !code.startsWith("0xef0100")), managers,
    totalAssets: ta, totalSupply: totalSupply ?? Z, sharePrice: units(perShare ?? Z, tokens[asset.toLowerCase()].decimals), totalDebt: td, available: ta > td ? ta - td : Z,
    depositCap: depositCap ?? Z, maxDeposit: maxDeposit ?? Z, perfFee: fee(perfFee), mgtFee: fee(mgtFee), ctrlMgtFee: fee(cMgt), earlyExitTo: exitTo ?? zeroAddress,
    softLiqDelay: Number(softDelay ?? Z), maxDelay: Number(maxDelay ?? Z), paused: Boolean(paused), controllerPaused: Boolean(cPaused),
    badDebt: badDebt ? (badDebt[0] as bigint) - (badDebt[1] as bigint) : Z, debtFeed: feeds[0],
    subVaults: subs.map(([s, weight, active], i) => {
      const m = backend.subVaults.find((x) => x.address.toLowerCase() === s.toLowerCase());
      return { address: s, weight: Number(weight), active, name: m?.name ?? subInfo[i * 4]?.replace(/^EVK Vault /, "Euler ") ?? short(s), symbol: subInfo[i * 4 + 1] ?? "", assets: (held[i] ?? Z) as bigint, liquidity: subInfo[i * 4 + 3], apy: m?.apy, provider: m?.provider?.name, logo: isAave(s) ? AAVE.logo : m?.provider?.key === "euler" || isEuler(subInfo[i * 4]) ? "/logos/euler.png" : m?.url?.includes("app.morpho.org") ? "/logos/morpho.png" : m?.provider?.logoUrl, url: m?.url };
    }),
    collaterals,
    markets: [...markets.values()].map((m) => ({ ...m, offers: m.offers.sort((x, y) => x.rate - y.rate) })).sort((x, y) => x.maturity - y.maturity),
    delays, windows, readAt: Math.floor(Date.now() / 1000),
  };
}

export type Account = { address: Address; asset: bigint; shares: bigint; shareValue: bigint; maxRedeem: bigint; assetAllowance: bigint; ctrlAllowance: bigint; collateral: Record<string, { wallet: bigint; deposited: bigint; allowance: bigint }>; positions: Position[]; isManager: boolean };
export async function readAccount(client: PublicClient, v: Vault, user: Address): Promise<Account> {
  const cs = v.collaterals.map((c) => c.token.address);
  const E = (address: Address, functionName: string, args: readonly unknown[]): Q => ({ address, abi: erc20Abi, functionName, args });
  const r = await many(client, [
    E(v.asset.address, "balanceOf", [user]), E(v.address, "balanceOf", [user]),
    { address: v.address, abi: vaultAbi, functionName: "maxRedeem", args: [user] },
    E(v.asset.address, "allowance", [user, v.address]), E(v.asset.address, "allowance", [user, v.controller]),
    { address: v.managers, abi: managerAbi, functionName: "isManager", args: [user] },
    ...cs.flatMap((c) => [
      E(c, "balanceOf", [user]), E(c, "allowance", [user, v.controller]),
      { address: v.controller, abi: controllerAbi, functionName: "collateralBalance", args: [user, c] },
      { address: v.controller, abi: controllerAbi, functionName: "positionCount", args: [user, c] },
    ]),
  ]);
  // A failed read is not a zero balance.
  if (r[0] === undefined || r[1] === undefined) throw new Error("Could not read your balances from Monad");
  const shares = r[1] as bigint;
  const idx = cs.flatMap((c, i) => Array.from({ length: Number(r[6 + i * 4 + 3] ?? 0) }, (_, k) => ({ c, k })));
  const extra: any[] = await many(client, [
    { address: v.address, abi: vaultAbi, functionName: "convertToAssets", args: [shares] },
    ...idx.map(({ c, k }) => ({ address: v.controller, abi: controllerAbi, functionName: "positionsOf", args: [user, c, BigInt(k)] })),
  ]);
  if (extra.some((x) => x === undefined)) throw new Error("Could not read your positions from Monad");
  return {
    address: user, asset: r[0] ?? Z, shares, shareValue: (extra[0] ?? Z) as bigint, maxRedeem: r[2] ?? Z, assetAllowance: r[3] ?? Z, ctrlAllowance: r[4] ?? Z, isManager: Boolean(r[5]),
    collateral: Object.fromEntries(cs.map((c, i) => [c.toLowerCase(), { wallet: r[6 + i * 4] ?? Z, allowance: r[6 + i * 4 + 1] ?? Z, deposited: r[6 + i * 4 + 2] ?? Z }])),
    positions: idx.map(({ c }, i) => ({ c, p: extra[i + 1] })).filter(({ p }) => p && p[3] > Z).map(({ c, p }) => ({ collateral: c, maturity: Number(p[0]), rate: Number(p[1]), earlyExit: Number(p[2]), debt: p[3] })),
  };
}
/** Debt today, collateral value and LTV for one collateral of an account. */
export function health(v: Vault, a: Account, c: Collateral, now: number, addDebt = Z, addCollateral = Z) {
  const debt = a.positions.filter((p) => p.collateral.toLowerCase() === c.token.address.toLowerCase()).reduce((s, p) => s + presentValue(p.debt, p.rate, p.maturity, now), Z) + addDebt;
  const coll = (a.collateral[c.token.address.toLowerCase()]?.deposited ?? Z) + addCollateral;
  const debtUsd = units(debt, v.asset.decimals) * (v.debtFeed.price ?? 0), collUsd = units(coll, c.token.decimals) * (c.feed.price ?? 0);
  return { debt, coll, debtUsd, collUsd, ltv: debtUsd === 0 ? 0 : collUsd > 0 ? debtUsd / collUsd : Infinity };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
