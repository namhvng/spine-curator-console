"use client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { PublicClient } from "viem";
import { usePublicClient } from "wagmi";
import { readVault, type VaultSnapshot } from "./reader";
import { useStore } from "./store";

export function useSnapshot() {
  const client = usePublicClient() as PublicClient | undefined;
  const vault = useStore((s) => s.vault);
  const fromBlocks = useStore((s) => s.fromBlocks);
  const setFromBlock = useStore((s) => s.setFromBlock);
  const [progress, setProgress] = useState("");
  const fb = vault ? fromBlocks[vault.toLowerCase()] : undefined;

  const q = useQuery<VaultSnapshot>({
    queryKey: ["vault", vault, fb],
    enabled: Boolean(client && vault),
    queryFn: async () => {
      const snap = await readVault(client!, vault!, fb ? BigInt(fb) : undefined, setProgress);
      if (!fb && snap.logsFrom !== undefined) setFromBlock(vault!, snap.logsFrom.toString());
      setProgress("");
      return snap;
    },
    refetchInterval: 60_000,
  });
  return { ...q, snap: q.data, progress };
}
