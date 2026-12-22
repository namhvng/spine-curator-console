import type { Address, Hex, PublicClient } from "viem";

/**
 * Simulates a call before it is sent. RISE's public RPC is load-balanced, and right after a
 * transaction one node can still be a block behind, so a step that depends on the previous one
 * (approve → deposit, create → configure) can fail the first simulation. Retry a few times
 * before treating it as a real revert.
 */
export async function simulateWithRetry(client: PublicClient, account: Address, to: Address, data: Hex, attempts = 6, delayMs = 2000) {
  for (let i = 0; ; i++) {
    try {
      return await client.call({ account, to, data });
    } catch (e) {
      if (i >= attempts - 1) throw e;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}
