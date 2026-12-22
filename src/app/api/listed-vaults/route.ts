import { decodeAbiParameters, getAddress, parseEventLogs, toEventSelector, type Address, type Hex } from "viem";
import { guarded } from "@/server/errors";
import { serverClient } from "@/server/chain";
import { allVaults } from "@/server/vaultList";
import { readMany } from "@/lib/reader";
import { vaultV2Abi } from "@/lib/abis/vaultV2Abi";
import { CONFIG_VAULTS, isListedRole } from "@/lib/listing";
import { EXPLORER } from "@/lib/config";
import { marketParamsComponents, morphoMarketId, type MarketParams } from "@/lib/ids";
import { json } from "@/server/http";

export const maxDuration = 60;
const INCREASE_CAP = toEventSelector("IncreaseAbsoluteCap(bytes32,bytes,uint256)");

/** Morpho markets a vault has ever raised a cap on (from the explorer), so a new market shows before any funds go in. */
async function cappedMarkets(vault: Address): Promise<{ id: Hex; idData: Hex }[]> {
  const url = `${EXPLORER}/api?module=logs&action=getLogs&address=${vault}&topic0=${INCREASE_CAP}&fromBlock=0&toBlock=latest`;
  const r = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) return [];
  const j = (await r.json()) as { result?: { topics: Hex[]; data: Hex; address: Address; blockNumber: string; transactionHash: Hex; logIndex: string }[] };
  const logs = (Array.isArray(j.result) ? j.result : []).map((l) => ({ ...l, topics: l.topics.filter(Boolean) as [Hex, ...Hex[]] }));
  const parsed = parseEventLogs({ abi: vaultV2Abi, logs: logs as never, eventName: "IncreaseAbsoluteCap" }) as unknown as { args: { id: Hex; idData: Hex } }[];
  const out = new Map<string, { id: Hex; idData: Hex }>();
  for (const l of parsed) {
    try {
      const [tag, , params] = decodeAbiParameters([{ type: "string" }, { type: "address" }, { type: "tuple", components: marketParamsComponents }], l.args.idData) as unknown as [string, Address, MarketParams];
      if (tag === "this/marketParams") out.set(l.args.id, { id: morphoMarketId(params), idData: l.args.idData });
    } catch {
      /* adapter or collateral cap */
    }
  }
  return [...out.entries()].map(([capId, v]) => ({ id: v.id, idData: capId as Hex }));
}

/** Vaults shown on Earn: NEXT_PUBLIC_VAULTS plus every vault owned or curated by NEXT_PUBLIC_CURATORS, with their capped markets. */
export const GET = guarded("api_listed_vaults", async () => {
  const client = serverClient();
  const vaults = await allVaults();
  const v = (address: Address, functionName: string, args?: readonly unknown[]) => ({ address, abi: vaultV2Abi, functionName, args });
  const roles = await readMany(client, vaults.flatMap((a) => [v(a, "owner"), v(a, "curator")]));
  const listed = vaults.filter((a, i) => CONFIG_VAULTS.some((c) => c.toLowerCase() === a.toLowerCase()) || isListedRole(roles[2 * i], roles[2 * i + 1]));
  const withMarkets = await Promise.all(listed.map(async (address) => {
    const caps = await cappedMarkets(address).catch(() => []);
    // keep markets whose cap is still above zero
    const now = await readMany(client, caps.map((c) => v(address, "absoluteCap", [c.idData])));
    return { address: getAddress(address), markets: caps.filter((_, i) => (now[i] ?? BigInt(0)) > BigInt(0)).map((c) => c.id) };
  }));
  return json({ vaults: withMarkets }, 30);
});
