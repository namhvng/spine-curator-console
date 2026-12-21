"use client";
import { useQueries, useQuery } from "@tanstack/react-query";
import type { Address, Hex, PublicClient } from "viem";
import { isAddress, isHex } from "viem";
import { useAccount, usePublicClient } from "wagmi";
import { readVault, type VaultSnapshot } from "./reader";
import { readBorrowPosition, readMarketDetail, readVaultUser, type MarketDetail } from "./user";
import { useStore } from "./store";
import { demo, demoMarket, isDemoVault } from "./demo";

const envList = (v?: string) => (v ?? "").split(/[\s,]+/).filter(Boolean);
/** Vaults listed on the Earn page: NEXT_PUBLIC_VAULTS plus any the user opened. */
export const CONFIG_VAULTS = envList(process.env.NEXT_PUBLIC_VAULTS).filter((a) => isAddress(a)) as Address[];
/** Extra markets for the Borrow page, by Morpho id. */
export const CONFIG_MARKETS = envList(process.env.NEXT_PUBLIC_MARKETS).filter((a) => isHex(a) && a.length === 66) as Hex[];

const uniq = <T extends string>(xs: T[]) => [...new Map(xs.map((x) => [x.toLowerCase(), x])).values()];

export function useVaultAddresses() {
  const userVaults = useStore((s) => s.userVaults);
  return uniq([...CONFIG_VAULTS, ...userVaults]);
}

async function fetchVault(client: PublicClient, a: Address) {
  return readVault(client, a, undefined, undefined, { history: false });
}

export function useVault(address?: string) {
  const client = usePublicClient() as PublicClient | undefined;
  const isDemo = isDemoVault(address);
  return useQuery<VaultSnapshot>({
    queryKey: ["user-vault", address?.toLowerCase()],
    enabled: Boolean(address && (isDemo || (client && isAddress(address)))),
    queryFn: () => (isDemo ? Promise.resolve(demo().snap) : fetchVault(client!, address as Address)),
    refetchInterval: isDemo ? false : 30_000,
  });
}

/** All Earn-page vaults. Falls back to the sample vault when none is configured. */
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
  const isDemo = addrs.length === 0;
  const vaults = isDemo ? [demo().snap] : qs.map((q) => q.data).filter((x): x is VaultSnapshot => Boolean(x));
  const errors = qs.map((q, i) => (q.error ? { address: addrs[i], message: (q.error as Error).message } : undefined)).filter(Boolean) as { address: Address; message: string }[];
  return { vaults, isDemo, loading: qs.some((q) => q.isLoading), errors };
}

export function useMarket(id?: string) {
  const client = usePublicClient() as PublicClient | undefined;
  const dm = demoMarket(id);
  return useQuery<MarketDetail | undefined>({
    queryKey: ["user-market", id?.toLowerCase()],
    enabled: Boolean(id && (dm || (client && isHex(id) && id.length === 66))),
    queryFn: () => (dm ? Promise.resolve(dm) : readMarketDetail(client!, id as Hex)),
    refetchInterval: dm ? false : 30_000,
  });
}

/** Borrow-page markets: those the listed vaults lend to, plus configured and user-opened ids. */
export function useMarkets() {
  const client = usePublicClient() as PublicClient | undefined;
  const { vaults, isDemo, loading } = useVaults();
  const userMarkets = useStore((s) => s.userMarkets);
  const realOnes = CONFIG_MARKETS.length > 0 || userMarkets.length > 0;
  const fromVaults = isDemo && realOnes ? [] : vaults.flatMap((v) => v.markets.map((m) => m.id));
  const ids = uniq([...fromVaults, ...CONFIG_MARKETS, ...userMarkets]);
  const qs = useQueries({
    queries: ids.map((id) => {
      const dm = demoMarket(id);
      return {
        queryKey: ["user-market", id.toLowerCase()],
        enabled: Boolean(dm || client),
        queryFn: () => (dm ? Promise.resolve(dm) : readMarketDetail(client!, id)),
        refetchInterval: dm ? (false as const) : 30_000,
      };
    }),
  });
  const markets = qs.map((q) => q.data).filter((x): x is MarketDetail => Boolean(x));
  return { markets, isDemo: isDemo && markets.every((m) => demoMarket(m.id)), loading: loading || qs.some((q) => q.isLoading) };
}

export function useVaultPosition(snap?: VaultSnapshot) {
  const client = usePublicClient() as PublicClient | undefined;
  const { address } = useAccount();
  return useQuery({
    queryKey: ["vault-pos", snap?.vault.toLowerCase(), address],
    enabled: Boolean(client && address && snap && !isDemoVault(snap.vault)),
    queryFn: () => readVaultUser(client!, snap!, address!),
    refetchInterval: 15_000,
  });
}

export function useBorrowPosition(m?: MarketDetail) {
  const client = usePublicClient() as PublicClient | undefined;
  const { address } = useAccount();
  return useQuery({
    queryKey: ["borrow-pos", m?.id, address],
    enabled: Boolean(client && address && m && !demoMarket(m.id)),
    queryFn: () => readBorrowPosition(client!, m!, address!),
    refetchInterval: 15_000,
  });
}
