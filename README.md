# Spine · Morpho on RISE

Spine's lending site for Morpho on RISE, in the Spine design:

- `/` Earn: curated vaults (Morpho Vault V2), with a vault page to deposit and withdraw.
- `/borrow` Borrow: the markets those vaults lend to, with a market page to supply collateral, borrow, repay and withdraw.
- `/curator` the curator console (owner, curator, allocator, sentinel, deploy), with wallet, Safe and export signing.

Which vaults appear: `NEXT_PUBLIC_VAULTS` (comma-separated addresses) plus any vault a visitor opens by address. Extra markets: `NEXT_PUBLIC_MARKETS` (Morpho ids). Everything shown is read live from RISE; with no vault configured the pages are empty until one is opened by address.

Wallet: set `NEXT_PUBLIC_PRIVY_APP_ID` (and optionally `NEXT_PUBLIC_PRIVY_CLIENT_ID`) to use Privy login (wallets, email, Google, embedded wallets on RISE). Without it the site uses the browser wallet. Add the site domain to the Privy app's allowed origins.

Borrowing is capped in the UI at Max LTV = LLTV − 5 points. Curator name shown on the Earn page: `NEXT_PUBLIC_CURATOR_NAME` (default DACM).

Tests: `test/e2e.ts` (console library against real bytecode on anvil), then `test/user-setup.ts` and `test/user-ui.py` (deposit, withdraw, borrow, repay in a browser).


A web console for deploying and curating a Morpho Vault V2 on RISE (chain 4153), built by Spine for DACM.

## What it covers

- **Dashboard**: assets, idle and lent-out USDC, estimated net APY, roles, fees, max rate, liquidity market, markets (utilization, borrow and supply APY, rate at target), caps and allocations, timelocks, adapters and pending timelocked actions.
- **Curator**: caps (adapter, collateral, market), allocators, adapter registry, adding and removing adapters, force-deallocate penalty, performance and management fees, gates, timelocks, abdication, and the Morpho market adapter's own timelocked settings. Every timelocked change is a submit followed by an execute; with a zero timelock both can be queued together.
- **Allocator**: allocate and deallocate, liquidity market, max rate, and Public Allocator settings.
- **Sentinel**: zero caps per market or collateral, deallocate, revoke pending changes, and a full lockdown.
- **Owner**: curator, sentinels, name and symbol, ownership transfer.
- **Deploy & markets**: create the vault, dead deposit, create the Morpho market adapter, create a Morpho Blue market (with oracle, LLTV and IRM checks), seed it, and connect it to the vault with caps.

## Sending transactions

Everything goes into a queue on the right. From there:

- **Wallet**: send from a browser wallet (Rabby, MetaMask). Each call is simulated first; vault-only batches can go in one `vault.multicall` transaction.
- **Safe multisig**: builds a Safe 1.4.1 transaction (batched through MultiSendCallOnly). RISE has no Safe transaction service, so signatures are collected in the console: each owner imports the share code, signs, and passes the code on. Any owner can execute once the threshold is met.
- **Export**: Safe Transaction Builder JSON, or raw calls.

## Configuration

Addresses come from Morpho's RISE deployment list (`src/lib/config.ts`). Optional environment variables:

- `NEXT_PUBLIC_RISE_RPC`: RPC URL (default `https://rpc.risechain.com`)
- `NEXT_PUBLIC_ADDRESSES`: JSON overriding any address, for testing
- `NEXT_PUBLIC_NO_MULTICALL=1`: read without Multicall3

Pending actions, allocators and sentinels come from the vault's event history. If the RPC can't find the vault's deployment block, set the start block under Settings.
