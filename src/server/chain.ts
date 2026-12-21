import { createPublicClient, http, parseAbi, type PublicClient } from "viem";
import { chain, DEFAULT_RPC } from "@/lib/config";

// Server-side reads can use a private RPC (RISE_RPC_URL) so the public one isn't hammered.
let client: PublicClient | undefined;
export function serverClient(): PublicClient {
  client ??= createPublicClient({ chain, transport: http(process.env.RISE_RPC_URL || DEFAULT_RPC, { batch: { batchSize: 50 }, retryCount: 2, timeout: 20_000 }) }) as PublicClient;
  return client;
}

/** Morpho Blue events (EventsLib.sol); the compiled Morpho ABI doesn't carry them. */
export const morphoEvents = parseAbi([
  "event CreateMarket(bytes32 indexed id, (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) marketParams)",
  "event Supply(bytes32 indexed id, address indexed caller, address indexed onBehalf, uint256 assets, uint256 shares)",
  "event Withdraw(bytes32 indexed id, address caller, address indexed onBehalf, address indexed receiver, uint256 assets, uint256 shares)",
  "event Borrow(bytes32 indexed id, address caller, address indexed onBehalf, address indexed receiver, uint256 assets, uint256 shares)",
  "event Repay(bytes32 indexed id, address indexed caller, address indexed onBehalf, uint256 assets, uint256 shares)",
  "event SupplyCollateral(bytes32 indexed id, address indexed caller, address indexed onBehalf, uint256 assets)",
  "event WithdrawCollateral(bytes32 indexed id, address caller, address indexed onBehalf, address indexed receiver, uint256 assets)",
  "event Liquidate(bytes32 indexed id, address indexed caller, address indexed borrower, uint256 repaidAssets, uint256 repaidShares, uint256 seizedAssets, uint256 badDebtAssets, uint256 badDebtShares)",
]);

export const factoryEvents = parseAbi(["event CreateVaultV2(address indexed owner, address indexed asset, bytes32 salt, address indexed newVaultV2)"]);
