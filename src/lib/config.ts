import type { Address, Chain } from "viem";
import { defineChain } from "viem";
import { rise } from "viem/chains";

// Morpho deployment on RISE (docs.morpho.org/developers/contracts/addresses, RISE tab)
// plus Safe v1.4.1 canonical MultiSendCallOnly. Any entry can be overridden with
// NEXT_PUBLIC_ADDRESSES (JSON) for testing against a local chain.
const RISE_ADDRESSES = {
  morpho: "0x363D2Ba422Db2552752f2EB10b419f0Eb5defD31",
  adaptiveCurveIrm: "0x36ef707A1334d35b3056d0088DdA8b82b86948D1",
  chainlinkOracleV2Factory: "0x8FCcF489b1F9EC73E8B5Aa71432996cD08B3f6C3",
  vaultV2Factory: "0x0B84EdB54100687Cca40041bE88b17c4DD8FCEb0",
  marketAdapterFactory: "0x834FA78df6de3f391fBAb743D194AC7A7ac8E8A5",
  vaultV1AdapterFactory: "0x3249124cEAFa75fb06877FE00d3aCF2B512D9C6F",
  registryList: "0x189110d96Eeec6682B4E78d23495c4B8edEeE125",
  marketRegistryV2: "0x3C99ce864CF0Be944d758fCc11A12723488A40Ad",
  publicAllocator: "0xFCfc09e06Fe924bc52D58cC3Cc48be7Bc95e5572",
  multiSendCallOnly: "0x9641d764fc13c8B624c04430C7356C1C7C8102e2",
} as const;

export type AddressBook = { [K in keyof typeof RISE_ADDRESSES]: Address };

function loadAddresses(): AddressBook {
  const raw = process.env.NEXT_PUBLIC_ADDRESSES;
  if (!raw) return RISE_ADDRESSES;
  try {
    return { ...RISE_ADDRESSES, ...(JSON.parse(raw) as Partial<AddressBook>) };
  } catch {
    return RISE_ADDRESSES;
  }
}

export const ADDR: AddressBook = loadAddresses();

export const DEAD: Address = "0x000000000000000000000000000000000000dEaD";

export const DEFAULT_RPC = process.env.NEXT_PUBLIC_RISE_RPC || rise.rpcUrls.default.http[0];

const useMulticall = process.env.NEXT_PUBLIC_NO_MULTICALL !== "1";

export const chain: Chain = defineChain({
  ...rise,
  rpcUrls: { default: { http: [DEFAULT_RPC] } },
  contracts: useMulticall ? rise.contracts : {},
});

export const EXPLORER = rise.blockExplorers.default.url;

// LLTVs historically enabled by Morpho governance. The UI checks isLltvEnabled on chain.
export const LLTV_OPTIONS = ["0", "38.5", "62.5", "77", "86", "91.5", "94.5", "96.5", "98"];
