"use client";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Address } from "viem";
import type { Action } from "./actions";

type State = {
  vault?: Address;
  recentVaults: Address[];
  fromBlocks: Record<string, string>;
  safe?: Address;
  queue: Action[];
  /** vaults and markets a user opened on the Earn/Borrow pages */
  userVaults: Address[];
  userMarkets: `0x${string}`[];
  addUserVault: (v: Address) => void;
  addUserMarket: (id: `0x${string}`) => void;
  setVault: (v?: Address) => void;
  setFromBlock: (vault: Address, block: string) => void;
  setSafe: (s?: Address) => void;
  add: (...a: Action[]) => void;
  remove: (id: string) => void;
  move: (id: string, dir: -1 | 1) => void;
  clear: () => void;
};

const bigintSafe = {
  getItem: (name: string) => {
    const s = typeof window === "undefined" ? null : window.localStorage.getItem(name);
    return s ? JSON.parse(s, (_k, v) => (typeof v === "string" && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v)) : null;
  },
  setItem: (name: string, value: unknown) => {
    try {
      window.localStorage.setItem(name, JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? `${v}n` : v)));
    } catch {
      /* storage unavailable */
    }
  },
  removeItem: (name: string) => {
    try {
      window.localStorage.removeItem(name);
    } catch {
      /* ignore */
    }
  },
};

export const useStore = create<State>()(
  persist(
    (set) => ({
      recentVaults: [],
      fromBlocks: {},
      queue: [],
      userVaults: [],
      userMarkets: [],
      addUserVault: (v) => set((s) => ({ userVaults: s.userVaults.some((x) => x.toLowerCase() === v.toLowerCase()) ? s.userVaults : [...s.userVaults, v] })),
      addUserMarket: (id) => set((s) => ({ userMarkets: s.userMarkets.some((x) => x.toLowerCase() === id.toLowerCase()) ? s.userMarkets : [...s.userMarkets, id] })),
      setVault: (v) =>
        set((s) => ({
          vault: v,
          recentVaults: v ? [v, ...s.recentVaults.filter((x) => x.toLowerCase() !== v.toLowerCase())].slice(0, 8) : s.recentVaults,
        })),
      setFromBlock: (vault, block) => set((s) => ({ fromBlocks: { ...s.fromBlocks, [vault.toLowerCase()]: block } })),
      setSafe: (safe) => set({ safe }),
      add: (...a) => set((s) => ({ queue: [...s.queue, ...a] })),
      remove: (id) => set((s) => ({ queue: s.queue.filter((x) => x.id !== id) })),
      move: (id, dir) =>
        set((s) => {
          const q = [...s.queue];
          const i = q.findIndex((x) => x.id === id);
          const j = i + dir;
          if (i < 0 || j < 0 || j >= q.length) return s;
          [q[i], q[j]] = [q[j], q[i]];
          return { queue: q };
        }),
      clear: () => set({ queue: [] }),
    }),
    { name: "rise-curator-console", storage: bigintSafe },
  ),
);
