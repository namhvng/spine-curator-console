import type { Address, Hex } from "viem";
import { isAddress, isHex } from "viem";

const envList = (v?: string) => (v ?? "").split(/[\s,]+/).filter(Boolean);
/** Vaults listed on the Earn page (NEXT_PUBLIC_VAULTS). */
export const CONFIG_VAULTS = envList(process.env.NEXT_PUBLIC_VAULTS).filter((a) => isAddress(a)) as Address[];
/** Extra markets for the Borrow page, by Morpho id. */
export const CONFIG_MARKETS = envList(process.env.NEXT_PUBLIC_MARKETS).filter((a) => isHex(a) && a.length === 66) as Hex[];
/** NEXT_PUBLIC_ONLY_LISTED=1: Earn shows only NEXT_PUBLIC_VAULTS, Borrow only their markets (plus NEXT_PUBLIC_MARKETS). */
export const ONLY_LISTED = process.env.NEXT_PUBLIC_ONLY_LISTED === "1";
export const isListedVault = (a?: string) => !!a && CONFIG_VAULTS.some((v) => v.toLowerCase() === a.toLowerCase());
