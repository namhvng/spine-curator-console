"use client";
import { useQueries, useQuery } from "@tanstack/react-query";
import type { Address, Hex, PublicClient } from "viem";
import { isAddress, isHex, zeroAddress } from "viem";
import { useAccount, usePublicClient } from "wagmi";
import { readVault, type VaultSnapshot } from "./reader";
import { readBorrowPosition, readMarketDetail, readVaultUser, type MarketDetail } from "./user";
import { useStore } from "./store";
import { useApi } from "./api";

const envList = (v?: string) => (v ?? "").split(/[\s,]+/).filter(Boolean);
/** Vaults listed on the Earn page: NEXT_PUBLIC_VAULTS plus any the user opened. */
export const CONFIG_VAULTS = envList(process.env.NEXT_PUBLIC_VAULTS).filter((a) => isAddress(a)) as Address[];
/** Extra markets for the Borrow page, by Morpho id. */
export const CONFIG_MARKETS = envList(process.env.NEXT_PUBLIC_MARKETS).filter((a) => isHex(a) && a.length === 66) as Hex[];

const uniq = <T extends string>(xs: T[]) => [...new Map(xs.map((x) => [x.toLowerCase(), x])).values()];

/** NEXT_PUBLIC_ONLY_LISTED=1: Earn shows only NEXT_PUBLIC_VAULTS, Borrow only their markets (plus NEXT_PUBLIC_MARKETS). */
export const ONLY_LISTED = process.env.NEXT_PUBLIC_ONLY_LISTED === "1";

export const isListedVault = (a?: string) => !!a && CONFIG_VAULTS.some((v) => v.toLowerCase() === a.toLowerCase());

/** Listed vaults first, then any the visitor opened, then every Vault V2 the indexer found on RISE. */
export function useVaultAddresses() {
  const userVaults = useStore((s) => s.userVaults);
  const { data } = useApi<{ vaults: { address: Address }[] }>(ONLY_LISTED ? undefined : "/api/vaults", 120_000);
  if (ONLY_LISTED) return uniq([...CONFIG_VAULTS]);
  return uniq([...CONFIG_VAULTS, ...userVaults, ...(data?.vaults ?? []).slice(0, 30).map((v) => v.address)]);
}

async function fetchVault(client: PublicClient, a: Address) {
  return readVault(client, a, undefined, undefined, { history: false });
}

export function useVault(address?: string) {
  const client = usePublicClient() as PublicClient | undefined;
  return useQuery<VaultSnapshot>({
    queryKey: ["user-vault", address?.toLowerCase()],
    enabled: Boolean(address && client && isAddress(address)),
    queryFn: () => fetchVault(client!, address as Address),
    refetchInterval: 30_000,
  });
}

/** All Earn-page vaults, read from chain. */
export function useVaults() {
  const client = usePublicClient() as PublicClient | undefined;
  const addrs = useVaultAddresses();
  const qs = useQueries({
    queries: addrs.map((a) => ({
      queryKey: ["user-vault", a.toLowerCase()],
      enabled: Boolean(client),
      queryFn: () => fetchVault(client!, a),
      refetchInterval: 30_000,
    })),
  });
  const userVaults = useStore((st) => st.userVaults);
  const chosen = (a: string) => isListedVault(a) || userVaults.some((u) => u.toLowerCase() === a.toLowerCase());
  // Vaults the indexer found on their own are only shown once they look set up (known asset, a curator).
  const usable = (v: VaultSnapshot) => chosen(v.vault) || (v.asset.symbol !== "?" && v.curator !== zeroAddress);
  const vaults = qs.map((q) => q.data).filter((x): x is VaultSnapshot => Boolean(x) && usable(x!));
  const errors = qs.map((q, i) => (q.error && chosen(addrs[i]) ? { address: addrs[i], message: (q.error as Error).message } : undefined)).filter(Boolean) as { address: Address; message: string }[];
  return { vaults, configured: addrs.length, loading: qs.some((q) => q.isLoading), errors };
}

export function useMarket(id?: string) {
  const client = usePublicClient() as PublicClient | undefined;
  return useQuery<MarketDetail | undefined>({
    queryKey: ["user-market", id?.toLowerCase()],
    enabled: Boolean(id && client && isHex(id) && id.length === 66),
    queryFn: () => readMarketDetail(client!, id as Hex),
    refetchInterval: 30_000,
  });
}

/** Borrow-page markets: those the listed vaults lend to, plus configured and user-opened ids. */
export function useMarkets() {
  const client = usePublicClient() as PublicClient | undefined;
  const { vaults, loading } = useVaults();
  const userMarkets = useStore((s) => s.userMarkets);
  const { data } = useApi<{ markets: { id: Hex }[] }>(ONLY_LISTED ? undefined : "/api/markets", 120_000);
  const ids = ONLY_LISTED ? uniq([...vaults.flatMap((v) => v.markets.map((m) => m.id)), ...CONFIG_MARKETS]) : uniq([...vaults.flatMap((v) => v.markets.map((m) => m.id)), ...CONFIG_MARKETS, ...userMarkets, ...(data?.markets ?? []).map((m) => m.id)]);
  const qs = useQueries({
    queries: ids.map((id) => ({
      queryKey: ["user-market", id.toLowerCase()],
      enabled: Boolean(client),
      queryFn: () => readMarketDetail(client!, id),
      refetchInterval: 30_000,
    })),
  });
  const markets = qs.map((q) => q.data).filter((x): x is MarketDetail => Boolean(x));
  return { markets, loading: loading || qs.some((q) => q.isLoading) };
}

export function useVaultPosition(snap?: VaultSnapshot) {
  const client = usePublicClient() as PublicClient | undefined;
  const { address } = useAccount();
  return useQuery({
    queryKey: ["vault-pos", snap?.vault.toLowerCase(), address],
    enabled: Boolean(client && address && snap),
    queryFn: () => readVaultUser(client!, snap!, address!),
    refetchInterval: 15_000,
  });
}

export function useBorrowPosition(m?: MarketDetail) {
  const client = usePublicClient() as PublicClient | undefined;
  const { address } = useAccount();
  return useQuery({
    queryKey: ["borrow-pos", m?.id, address],
    enabled: Boolean(client && address && m),
    queryFn: () => readBorrowPosition(client!, m!, address!),
    refetchInterval: 15_000,
  });
}
