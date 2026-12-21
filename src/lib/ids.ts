import type { Address, Hex } from "viem";
import { decodeAbiParameters, encodeAbiParameters, keccak256 } from "viem";

export type MarketParams = {
  loanToken: Address;
  collateralToken: Address;
  oracle: Address;
  irm: Address;
  lltv: bigint;
};

export const marketParamsComponents = [
  { name: "loanToken", type: "address" },
  { name: "collateralToken", type: "address" },
  { name: "oracle", type: "address" },
  { name: "irm", type: "address" },
  { name: "lltv", type: "uint256" },
] as const;

const marketParamsTuple = { type: "tuple", components: marketParamsComponents } as const;

/** abi.encode(marketParams): the data the Blue adapter expects for allocate/deallocate/liquidity. */
export function marketData(mp: MarketParams): Hex {
  return encodeAbiParameters([marketParamsTuple], [mp]);
}

/** Morpho Blue market id: keccak256(abi.encode(marketParams)). */
export function morphoMarketId(mp: MarketParams): Hex {
  return keccak256(marketData(mp));
}

// Cap ids, exactly as MorphoMarketV1AdapterV2.ids() builds them.
export function adapterIdData(adapter: Address): Hex {
  return encodeAbiParameters([{ type: "string" }, { type: "address" }], ["this", adapter]);
}
export function collateralIdData(token: Address): Hex {
  return encodeAbiParameters([{ type: "string" }, { type: "address" }], ["collateralToken", token]);
}
export function marketIdData(adapter: Address, mp: MarketParams): Hex {
  return encodeAbiParameters(
    [{ type: "string" }, { type: "address" }, marketParamsTuple],
    ["this/marketParams", adapter, mp],
  );
}
export const capId = (idData: Hex): Hex => keccak256(idData);

export type CapKind = "adapter" | "collateral" | "market";
export type CapTarget = { kind: CapKind; idData: Hex; id: Hex; label: string };

/** Decodes abi.encode(marketParams), e.g. the vault's liquidityData. */
export function decodeMarketData(data: Hex): MarketParams | undefined {
  try {
    if (!data || data === "0x") return undefined;
    const [mp] = decodeAbiParameters([marketParamsTuple], data) as unknown as [MarketParams];
    return mp;
  } catch {
    return undefined;
  }
}
