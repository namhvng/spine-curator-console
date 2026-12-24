"use client";
import { createPortal } from "react-dom";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Address, Hex, PublicClient } from "viem";
import { BaseError, decodeErrorResult, isAddress, isAddressEqual } from "viem";
import { PrivyProvider, useConnectWallet, useLogin, usePrivy, useWallets } from "@privy-io/react-auth";
import { WagmiProvider as PrivyWagmiProvider, createConfig as createPrivyConfig, useSetActiveWallet } from "@privy-io/wagmi";
import { WagmiProvider, createConfig, createStorage, http, useAccount, useConnect, useDisconnect, usePublicClient, useSwitchChain, useWalletClient } from "wagmi";
import { injected } from "wagmi/connectors";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useWalletActions, WalletActionsContext } from "@/lib/wallet";
import { SpineMark } from "@/components/spine/Header";
import { strategyAbi } from "./loop";
import { isHidden, isRetired, isTest, LIST_SINCE, PRESETS, ASSETS, chain, controllerAbi, EXPLORER, MONAD_RPC, readAccount, readVault, short, vaultAbi, type Backend, type Call, type Vault, type Which, SHARPBYTE_VAULTS } from "./core";

// ---- wallet connection: Privy on Monad, separate from the RISE site's setup. Without a Privy app id it uses the browser wallet. ----
const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
const transports = { [chain.id]: http(MONAD_RPC, { batch: { batchSize: 20 }, retryCount: 4, retryDelay: 400 }) };
const storage = createStorage({ key: "spine-monad", storage: typeof window === "undefined" ? undefined : window.localStorage });
const config = createConfig({ chains: [chain], connectors: [injected({ shimDisconnect: true })], transports, storage, ssr: true });
// Default storage, shared with the RISE site, so a wallet connected there is picked up here.
const privyConfig = createPrivyConfig({ chains: [chain], transports, ssr: true });

function InjectedActions({ children }: { children: ReactNode }) {
  const { connect, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  return <WalletActionsContext.Provider value={{ connect: () => connect({ connector: connectors[connectors.length - 1], chainId: chain.id }), disconnect: () => disconnect(), connecting: isPending, provider: "injected" }}>{children}</WalletActionsContext.Provider>;
}
function PrivyActions({ children }: { children: ReactNode }) {
  const { ready, authenticated, logout } = usePrivy();
  const { wallets } = useWallets();
  const { setActiveWallet } = useSetActiveWallet();
  const { isConnected } = useAccount();
  const { disconnectAsync } = useDisconnect();
  // The wallet just picked in Privy's window. "" means whichever Privy put first.
  const [picked, setPicked] = useState<string>();
  const { login } = useLogin({ onComplete: ({ loginAccount }) => setPicked(loginAccount?.type === "wallet" ? loginAccount.address : "") });
  const { connectWallet } = useConnectWallet({ onSuccess: ({ wallet }) => setPicked(wallet.address) });
  useEffect(() => {
    if (picked === undefined) return;
    if (isConnected) return setPicked(undefined);
    const w = wallets.find((x) => x.address.toLowerCase() === picked.toLowerCase()) ?? (picked ? undefined : wallets[0]);
    if (w) { setPicked(undefined); void setActiveWallet(w); }
  }, [picked, wallets, isConnected, setActiveWallet]);
  // A wallet can be connected without a Privy sign-in (carried over from the RISE site), so drop the wallet as well as the sign-in.
  const disconnect = async () => {
    setPicked(undefined);
    await disconnectAsync().catch(() => undefined);
    if (authenticated) await logout().catch(() => undefined);
  };
  // Signed in but without a wallet: open the wallet picker instead.
  return <WalletActionsContext.Provider value={{ connect: () => (authenticated ? connectWallet() : login()), disconnect: () => void disconnect(), connecting: !ready, provider: "privy" }}>{children}</WalletActionsContext.Provider>;
}

export function MonadApp({ children }: { children: ReactNode }) {
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1, staleTime: 15_000 } } }));
  const body = (
    <div className="monad">
      <MonadHeader />
      {children}
      <Tray />
    </div>
  );
  if (!PRIVY_APP_ID) return <WagmiProvider config={config}><QueryClientProvider client={qc}><InjectedActions>{body}</InjectedActions></QueryClientProvider></WagmiProvider>;
  return (
    <PrivyProvider
      appId={PRIVY_APP_ID}
      clientId={process.env.NEXT_PUBLIC_PRIVY_CLIENT_ID || undefined}
      config={{
        appearance: { theme: "light", accentColor: "#6e56cf", walletChainType: "ethereum-only", landingHeader: "Connect to Spine Monad" },
        loginMethods: ["wallet", "email", "google"],
        embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" } },
        defaultChain: chain,
        supportedChains: [chain],
      }}
    >
      <QueryClientProvider client={qc}><PrivyWagmiProvider config={privyConfig}><PrivyActions>{body}</PrivyActions></PrivyWagmiProvider></QueryClientProvider>
    </PrivyProvider>
  );
}

const NAV: [string, string, string[]][] = [
  ["/monad", "Earn", ["/monad/lend"]],
  ["/monad/borrow", "Borrow", []],
  ["/monad/portfolio", "Portfolio", []],
  ["/monad/vaults", "Vaults", []],
];

export const MonadMark = ({ z = 16 }: { z?: number }) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img src="/logos/monad.svg" width={z} height={z} alt="" aria-hidden="true" />
);

function MonadHeader() {
  const path = usePathname();
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [dark, setDark] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setMounted(true);
    setDark(document.documentElement.style.colorScheme === "dark");
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("click", h);
    return () => document.removeEventListener("click", h);
  }, []);
  const { address, isConnected, chainId } = useAccount();
  const { connect, connectors } = useConnect();
  const w = useWalletActions();
  const isPending = w.connecting;
  const { switchChain } = useSwitchChain();
  const wallets = connectors.length > 1 ? connectors.filter((c) => c.id !== "injected") : connectors;
  const flip = () => {
    const next = dark ? "light" : "dark";
    document.documentElement.style.colorScheme = next;
    try {
      localStorage.setItem("spine-theme", next);
    } catch {
      /* storage off */
    }
    setDark(!dark);
  };
  return (
    <header className="hd wrap">
      <Link className="logo" href="/monad"><SpineMark />Spine</Link>
      <nav className="pills" aria-label="Pages">
        {NAV.map(([href, label, also]) => (
          <Link key={href} href={href} className={(href === "/monad" ? path === href : path.startsWith(href)) || also.some((a) => path.startsWith(a)) ? "on" : ""}>{label}</Link>
        ))}
      </nav>
      <button className="thm" onClick={flip} aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}>{dark ? "☀" : "☾"}</button>
      <div className="acct" ref={ref}>
        {mounted && isConnected && chainId !== chain.id ? (
          <button className="acctBtn" onClick={() => switchChain({ chainId: chain.id })}>Switch to Monad</button>
        ) : (
          <button className="acctBtn" disabled={mounted && isPending} onClick={() => (mounted && !isConnected && (w.provider === "privy" || wallets.length === 1) ? w.connect() : setOpen((o) => !o))}>
            <MonadMark />{mounted && isConnected ? short(address) : mounted && isPending && w.provider === "injected" ? "Connecting…" : "Connect wallet"}
          </button>
        )}
        {open && (
          <div className="pop">
            {isConnected ? (
              <>
                <button className="a" onClick={() => navigator.clipboard.writeText(address ?? "")}><span>Copy address</span><span className="mute">{short(address)}</span></button>
                <button className="a" onClick={() => { w.disconnect(); setOpen(false); }}><span>Disconnect</span></button>
              </>
            ) : (
              wallets.map((c) => <button key={c.uid} className="a" onClick={() => { connect({ connector: c, chainId: chain.id }); setOpen(false); }}><span>{c.name}</span></button>)
            )}
          </div>
        )}
      </div>
    </header>
  );
}

// ---- saved in this browser: opened vaults, queued changes, submitted timelocks ----
export type Sent = { vault: Address; which: Which; data: Hex; by: Address; at: number };
type Store = {
  opened: Address[];
  tokens: Address[];
  tray: Call[];
  sent: Sent[];
  open: (a: Address) => void;
  track: (a: Address) => void;
  add: (c: Call | Call[]) => void;
  drop: (i: number) => void;
  clear: () => void;
  record: (s: Sent) => void;
};
const has = (l: Address[], a: Address) => l.some((x) => isAddressEqual(x, a));
export const useMonad = create<Store>()(
  persist(
    (set) => ({
      opened: [], tokens: [], tray: [], sent: [],
      open: (a) => set((s) => (has(s.opened, a) ? s : { opened: [...s.opened, a] })),
      track: (a) => set((s) => (has(s.tokens, a) ? s : { tokens: [...s.tokens, a] })),
      add: (c) => set((s) => ({ tray: [...s.tray, ...(Array.isArray(c) ? c : [c])] })),
      drop: (i) => set((s) => ({ tray: s.tray.filter((_, j) => j !== i) })),
      clear: () => set({ tray: [] }),
      record: (x) => set((s) => ({ sent: [...s.sent.filter((y) => !(y.data === x.data && y.by === x.by && y.vault === x.vault)), x] })),
    }),
    { name: "spine-monad-v1" },
  ),
);

// ---- data ----
export const fetchJson = async <T,>(url: string): Promise<T> => {
  const r = await fetch(url);
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? `Request failed (${r.status})`);
  return j as T;
};
export const indexer = <T,>(kind: string, address = "") => fetchJson<T>(`/monad/api/indexer?kind=${kind}&address=${address}`);
export const useClient = () => usePublicClient({ chainId: chain.id }) as PublicClient;
const EMPTY: Backend = { vaults: [], subVaults: [], tokens: [] };
export const useBackend = () => useQuery({ queryKey: ["backend"], queryFn: async () => {
      const b = await fetchJson<Backend>("/monad/api/spine?kind=lists").catch(() => EMPTY);
      return { ...b, tokens: [...b.tokens, ...[...ASSETS, ...PRESETS, { address: "0x3bd359C1119dA7Da1D913D1C4D2B7c461115433A" as Address, symbol: "WMON", displayName: "Wrapped MON", decimals: 18, iconUrl: "/logos/monad.svg" }].filter((a) => !b.tokens.some((t) => t.address.toLowerCase() === a.address.toLowerCase()))] };
    }, staleTime: 60_000 });

async function load(client: PublicClient, a: Address, backend: Backend, tokens: Address[]) {
  // The indexer knows collateral that has no market yet; the page still works without it.
  return readVault(client, a, backend, tokens, (controller) => indexer<{ collateralSets: { collateralToken: Address }[] }>("collaterals", controller).then((x) => (x.collateralSets ?? []).map((c) => c.collateralToken), () => []));
}
// The last vault list this browser loaded, shown at once while the fresh one is read.
const SAVED = "spine-monad-vaults-1", SAVED_ALL = "spine-monad-vaults-all-1", savedOne = (a: string) => `spine-monad-vault-1-${a.toLowerCase()}`;
type VaultList = { vaults: Vault[]; failed: number };
const save = (k: string, d: unknown) => { try { localStorage.setItem(k, JSON.stringify(d, (_, x) => (typeof x === "bigint" ? { $n: String(x) } : x))); } catch { /* storage is full or blocked */ } };
const saved = <T,>(k: string): T | undefined => { try { const t = localStorage.getItem(k); return t ? JSON.parse(t, (_, x) => (x && typeof x === "object" && typeof x.$n === "string" ? BigInt(x.$n) : x)) : undefined; } catch { return undefined; } };
export function useVault(address?: string) {
  const client = useClient();
  const { data: backend } = useBackend();
  const tokens = useMonad((s) => s.tokens);
  const ok = Boolean(address && isAddress(address));
  const [last, setLast] = useState<Vault>();
  useEffect(() => { setLast(address && isAddress(address) ? saved<Vault>(savedOne(address)) : undefined); }, [address]);
  return useQuery({ placeholderData: last, queryKey: ["vault", address?.toLowerCase(), tokens.length], enabled: Boolean(ok && backend), refetchInterval: 30_000, queryFn: async () => { const v = await load(client, address as Address, backend!, tokens); save(savedOne(v.address), v); return v; } });
}
/** Vaults Spine lists, those opened in this browser and, for curators, every vault the factory made. */
const shown = (d: VaultList): VaultList => ({ ...d, vaults: d.vaults.filter((v) => !isHidden(v.address) && !isRetired(v.address)) });
const current = (d: VaultList): VaultList => ({ ...d, vaults: d.vaults.filter((v) => !isRetired(v.address)) });
export function useVaults(all = false, on = true, retired = false) {
  const client = useClient();
  const { data: backend } = useBackend();
  const { opened, tokens } = useMonad();
  const [last, setLast] = useState<VaultList>();
  useEffect(() => { setLast(saved<VaultList>(all ? SAVED_ALL : SAVED)); }, [all]);
  return useQuery({
    placeholderData: (p?: VaultList) => p ?? last,
    select: retired ? undefined : all ? current : shown,
    queryKey: ["vaults", all, retired, opened.join(), tokens.length], enabled: Boolean(backend) && on, refetchInterval: 60_000,
    queryFn: async () => {
      const made = await indexer<{ spineVaultCreateds: { spineVaultAddress: Address; blockTimestamp: string }[] }>("vaults").catch(() => ({ spineVaultCreateds: [] }));
      const list = [...new Set([...backend!.vaults.filter((v) => all || v.listed !== false).map((v) => v.address), ...SHARPBYTE_VAULTS, ...opened, ...(made.spineVaultCreateds ?? []).filter((v) => all || Number(v.blockTimestamp) >= LIST_SINCE).map((v) => v.spineVaultAddress)].map((a) => a.toLowerCase()))].filter((a) => retired || !isRetired(a)) as Address[];
      const again = (a: Address) => load(client, a, backend!, tokens).catch(() => new Promise((r) => setTimeout(r, 1000)).then(() => load(client, a, backend!, tokens)));
      const r = await Promise.allSettled(list.map(again));
      const out = { vaults: r.flatMap((x) => (x.status === "fulfilled" ? [x.value] : [])), failed: r.filter((x) => x.status === "rejected").length };
      if (!out.failed) save(all ? SAVED_ALL : SAVED, out);
      return out;
    },
  });
}
export function useMe(v?: Vault) {
  const client = useClient();
  const { address } = useAccount();
  return useQuery({ queryKey: ["me", v?.address, address, v?.readAt], enabled: Boolean(v && address), placeholderData: (p) => p, queryFn: () => readAccount(client, v!, address!) });
}
export function useNow(every = 15) {
  const [t, set] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const i = setInterval(() => set(Math.floor(Date.now() / 1000)), every * 1000);
    return () => clearInterval(i);
  }, [every]);
  return t;
}

// ---- sending ----
const PLAIN: Record<string, string> = {
  OwnableUnauthorizedAccount: "Only the vault owner can do this",
  NotManager: "Only the owner or one of Spine's managers can do this",
  TimelockNotReady: "The delay has not passed yet",
  TimelockExpired: "The time to execute this change has passed. Submit it again",
  DataNotTimelocked: "No matching pending change for this wallet. The wallet that submitted it must execute it",
  TimelockAlreadySubmitted: "This change is already pending",
  NewDurationExceedsMaximumAllowedDelay: "Longer than the max delay set when the vault was created",
  NewDurationMustBeGreater: "The new delay must be longer than the current one",
  PriceFeedIsStale: "The price feed is out of date",
  ReachCollateralRisk: "This would go over the max LTV",
  ExceedBorrowLimit: "The offer or the collateral limit is full",
  InsufficientSubVaultLiquidity: "The vaults holding the idle money cannot pay this out right now",
  InvalidLTV: "The LTV levels are not valid. Use max below soft below liquidation",
  InvalidEarlyExitPenalty: "The early exit penalty must be lower than the rate",
  CannotRemoveConfigWithActiveBorrows: "There are still loans on this offer. Set its limit to zero instead",
  NoSoftLiquidationOrderSet: "This borrower has not set a soft liquidation order, so only a full liquidation is possible",
  AlreadyHardLiquidatable: "This loan is past its liquidation LTV. Use full liquidation",
  HealthFactorAboveLiquidationThreshold: "This loan is not past the LTV limit",
  PositionNotExpired: "The grace period has not ended yet",
  NoPositionFoundToLiquidate: "This loan is already closed",
  InvalidLiquidationFee: "The liquidation penalty must be above 0",
  CannotWithdrawUnderlyingAsset: "The deposit asset cannot be taken out this way",
  CannotWithdrawSubVaultAsset: "Shares of a routing destination cannot be taken out this way",
  DeadlineExpired: "This took too long to confirm. Try again",
  InsufficientRepay: "The sale did not cover the loan. Try again, or allow more slippage",
  InvalidMarket: "Pendle has no market for this collateral",
  InsufficientCollateralBalance: "More collateral than you have deposited",
  NoPermission: "Multiply was not allowed to act on this position",
  EnforcedPause: "This contract is paused",
  AssetMismatch: "That vault uses a different asset",
  ERC4626ExceededMaxDeposit: "Over the vault's deposit cap",
};
export function txError(e: unknown): string {
  if (e instanceof BaseError) {
    const raw = e.walk((x) => typeof (x as { data?: unknown }).data === "string") as { data?: Hex } | null;
    if (raw?.data && raw.data.length >= 10)
      for (const abi of [vaultAbi, controllerAbi, strategyAbi]) {
        try {
          const n = decodeErrorResult({ abi, data: raw.data }).errorName as string;
          return PLAIN[n] ?? n;
        } catch {
          /* next */
        }
      }
    return e.shortMessage;
  }
  return e instanceof Error ? e.message : String(e);
}
/** `data` can be made at the last moment, for prices that go stale. */
export type Run = { label: string; to: Address; data: Hex | (() => Promise<Hex>) };
const dataOf = (x: Run) => (typeof x.data === "function" ? x.data() : x.data);
type S = "todo" | "now" | "done" | "fail";
// A wallet that can't batch, or whose owner declined to turn batching on, answers with one of these. Nothing has been sent then.
const NO_BATCH = [4200, 5700, 5710, 5740, 5750, 5760, -32601, -32602, -32004];
const noBatch = (e: unknown) => e instanceof BaseError && Boolean(e.walk((x) => NO_BATCH.includes((x as { code?: number }).code ?? 0)));
/** Checks each transaction, sends it from the connected wallet and waits for it, in order. */
export function useRun() {
  const client = useClient();
  const { address } = useAccount();
  const { data: wallet } = useWalletClient();
  const qc = useQueryClient();
  const [steps, setSteps] = useState<Run[]>([]);
  const [state, setState] = useState<S[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (list: Run[], onDone?: (i: number, hash: Hex) => void) => {
    if (!wallet || !address || busy) return false;
    setSteps(list); setState(list.map(() => "todo")); setError(""); setBusy(true);
    const mark = (i: number, s: S) => setState((x) => x.map((y, j) => (j === i ? s : y)));
    let ok = true;
    // Several changes go as one all-or-nothing batch with one signature, if the wallet can (EIP-5792).
    if (list.length > 1) {
      let id = "";
      try {
        const can = (await wallet.getCapabilities({ account: address, chainId: chain.id }).catch(() => undefined))?.atomic?.status;
        if (can === "supported" || can === "ready") {
          setState(list.map(() => "now"));
          id = (await wallet.sendCalls({ account: address, chain, forceAtomic: true, calls: await Promise.all(list.map(async (x) => ({ to: x.to, data: await dataOf(x) }))) })).id;
          const s = await wallet.waitForCallsStatus({ id, timeout: 180_000 });
          if (s.status !== "success") throw new Error("The batch failed on chain. Nothing was changed.");
          setState(list.map(() => "done"));
          list.forEach((_, i) => onDone?.(i, s.receipts?.at(-1)?.transactionHash ?? "0x"));
          setBusy(false);
          qc.invalidateQueries();
          return true;
        }
      } catch (e) {
        // Once a batch has been handed over, never send the same changes a second time.
        if (id || !noBatch(e)) {
          setState(list.map(() => "fail")); setError(txError(e)); setBusy(false);
          qc.invalidateQueries();
          return false;
        }
        setState(list.map(() => "todo"));
      }
    }
    for (let i = 0; i < list.length && ok; i++) {
      mark(i, "now");
      try {
        const tx = { account: address, to: list[i].to, data: await dataOf(list[i]) };
        // A node can lag a block behind the previous step, so later steps get a few tries.
        let gas: bigint | undefined;
        for (let n = 0; gas === undefined; n++) {
          try {
            gas = await client.estimateGas(tx);
          } catch (e) {
            if (i === 0 || n >= 4) throw e;
            await new Promise((r) => setTimeout(r, 1200));
          }
        }
        // Monad charges the whole gas limit, so keep the margin small.
        const hash = await wallet.sendTransaction({ ...tx, chain, gas: (gas * BigInt(110)) / BigInt(100) });
        const r = await client.waitForTransactionReceipt({ hash });
        if (r.status !== "success") throw new Error("The transaction failed on chain");
        mark(i, "done");
        onDone?.(i, hash);
      } catch (e) {
        mark(i, "fail"); setError(txError(e)); ok = false;
      }
    }
    setBusy(false);
    qc.invalidateQueries();
    return ok;
  };
  return { run, steps, state, error, busy };
}
export function Steps({ r }: { r: ReturnType<typeof useRun> }) {
  if (!r.steps.length) return null;
  return (
    <>
      <ul className="steps">
        {r.steps.map((s, i) => <li key={i} className={r.state[i]}><span>{i + 1}. {s.label}</span><span>{{ done: "✓", fail: "✕", now: "Confirm in wallet…", todo: "" }[r.state[i]]}</span></li>)}
      </ul>
      {r.error && <div className="err">{r.error}</div>}
    </>
  );
}
export function useGate() {
  const { isConnected, chainId } = useAccount();
  const w = useWalletActions();
  const { switchChain } = useSwitchChain();
  const [m, setM] = useState(false);
  useEffect(() => setM(true), []);
  if (!m || !isConnected) return { ready: false, label: "Connect wallet", act: w.connect };
  if (chainId !== chain.id) return { ready: false, label: "Switch to Monad", act: () => switchChain({ chainId: chain.id }) };
  return { ready: true, label: "", act: () => {} };
}

/** Whether the connected wallet can send several changes as one batch. Undefined until known. */
function useCanBatch() {
  const { data: wallet } = useWalletClient();
  const { address, connector } = useAccount();
  return useQuery({
    queryKey: ["batch", address, connector?.uid], enabled: Boolean(wallet && address), staleTime: Infinity,
    queryFn: () => wallet!.getCapabilities({ account: address, chainId: chain.id }).then((c) => c?.atomic?.status === "supported" || c?.atomic?.status === "ready", () => false),
  }).data;
}

/** Curator changes collected across pages: check them, send them, or hand them to a Safe. */
function Tray() {
  const { tray, drop, clear, record } = useMonad();
  const client = useClient();
  const gate = useGate();
  const { address } = useAccount();
  const r = useRun(), batch = useCanBatch();
  const { data } = useVaults(true, tray.length > 0, true);
  const [checks, setChecks] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState("");
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => setChecks({}), [tray.length]);
  const ownerOf = (to: Address) => data?.vaults.find((v) => isAddressEqual(v.address, to) || isAddressEqual(v.controller, to));
  const owners = useMemo(() => [...new Set(tray.map((c) => { const v = ownerOf(c.to); return v ? (isAddressEqual(v.address, c.to) ? v.owner : v.controllerOwner) : undefined; }).filter(Boolean))] as Address[], [tray, data]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!mounted || !tray.length) return null;
  const notOwner = address && owners.some((o) => !isAddressEqual(o, address));
  const check = async () => {
    setMsg("Checking…");
    const out: Record<number, string> = {};
    await Promise.all(tray.map(async (c, i) => {
      const v = ownerOf(c.to);
      const from = v ? (isAddressEqual(v.address, c.to) ? v.owner : v.controllerOwner) : address;
      out[i] = await client.call({ account: from, to: c.to, data: c.data }).then(() => "ok", txError);
    }));
    setChecks(out);
    setMsg("Checked as the owner, against the chain right now. A change that needs an earlier one can fail until that one is done.");
  };
  const send = async () => {
    const list = [...tray];
    let done = 0;
    await r.run(list, (i) => {
      const c = list[i], v = ownerOf(c.to);
      if (c.inner && v && c.which && address) record({ vault: v.address, which: c.which, data: c.inner, by: address, at: Math.floor(Date.now() / 1000) });
      done++;
    });
    for (let i = 0; i < done; i++) drop(0);
    if (done === list.length) setMsg("");
  };
  const safeJson = () => {
    const body = JSON.stringify({ version: "1.0", chainId: "143", createdAt: Date.now(), meta: { name: "Spine Monad changes", description: tray.map((c) => c.label).join(" | ").slice(0, 800), txBuilderVersion: "1.16.5", createdFromSafeAddress: owners[0] ?? "", createdFromOwnerAddress: "" }, transactions: tray.map((c) => ({ to: c.to, value: "0", data: c.data, contractMethod: null, contractInputsValues: null })) }, null, 2);
    const url = URL.createObjectURL(new Blob([body], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "spine-monad-changes.json" });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    tray.forEach((c) => { const v = ownerOf(c.to); if (c.inner && v && c.which) record({ vault: v.address, which: c.which, data: c.inner, by: c.which === "vault" ? v.owner : v.controllerOwner, at: Math.floor(Date.now() / 1000) }); });
    setMsg("Saved. In the Safe app, open Transaction Builder and drop the file in.");
  };
  return (
    <aside className="mtray" aria-label="Changes to send">
      <div className="queue-head"><h3>{tray.length} change{tray.length === 1 ? "" : "s"} to send</h3><button className="btn btn-ghost" disabled={r.busy} onClick={clear}>Clear</button></div>
      <ol className="queue-list">
        {tray.map((c, i) => (
          <li key={i}>
            <div className="q-top"><span className="q-label">{c.label}</span><span className="q-btns"><button aria-label="Remove" disabled={r.busy} onClick={() => drop(i)}>✕</button></span></div>
            {c.note && <div className="q-meta">{c.note}</div>}
            {checks[i] && <div className={`q-meta ${checks[i] === "ok" ? "green" : "red"}`}>{checks[i] === "ok" ? "✓ Would succeed" : `✕ ${checks[i]}`}</div>}
          </li>
        ))}
      </ol>
      {notOwner && <p className="note note-warn">Your wallet is not the owner ({owners.map(short).join(", ")}). Use the Safe file.</p>}
      {tray.length > 1 && !r.busy && batch !== undefined && <p className="small muted">{batch ? `All ${tray.length} go in one signature. Your wallet may first ask to switch to a smart account.` : `This wallet can't combine changes, so it asks ${tray.length} times. MetaMask and Safe can do them in one.`}</p>}
      <Steps r={r} />
      {msg && <p className="small muted">{msg}</p>}
      <div className="tl-buttons">
        <button className="btn" disabled={r.busy} onClick={check}>Dry run</button>
        <button className="btn" disabled={r.busy} onClick={safeJson}>Save Safe file</button>
        <button className="btn btn-primary" disabled={r.busy || (gate.ready && Boolean(notOwner))} onClick={gate.ready ? send : gate.act}>{gate.ready ? "Send from wallet" : gate.label}</button>
      </div>
    </aside>
  );
}

// ---- small shared parts ----
export function VaultTabs() {
  const path = usePathname();
  const tabs: [string, string][] = [["/monad/vaults", "All vaults"], ["/monad/vaults/launch", "Launch"], ["/monad/vaults/liquidation", "Liquidation"]];
  return <nav className="tabs subtabs" aria-label="Vaults">{tabs.map(([href, l]) => <Link key={href} href={href} className={path === href ? "on" : ""} aria-current={path === href ? "page" : undefined}>{l}</Link>)}</nav>;
}
export function TokenIcon({ t, z = 32, tip = true }: { t: { symbol: string; icon?: string }; z?: number; tip?: boolean }) {
  const [bad, setBad] = useState(false);
  // eslint-disable-next-line @next/next/no-img-element
  if (t.icon && !bad) return <img className="ic" src={t.icon} alt={t.symbol} title={tip ? t.symbol : undefined} width={z} height={z} style={{ width: z, height: z }} onError={() => setBad(true)} />;
  return <span className="ic" title={tip ? t.symbol : undefined} style={{ width: z, height: z, fontSize: Math.round(z * 0.36), background: "#6e56cf" }}>{t.symbol.replace(/[^A-Za-z0-9]/g, "").slice(0, 2)}</span>;
}
/** Overlapping round logos, as on app.spine.finance. Hovering one shows its name. */
export function LogoStack({ items }: { items: { id: string; name: string; icon?: string }[] }) {
  const [on, setOn] = useState<{ i: number; x: number; y: number }>();
  if (!items.length) return <>—</>;
  const shown = items.slice(0, 4);
  return (
    <span className="stk" role="img" aria-label={items.map((x) => x.name).join(", ")} onMouseLeave={() => setOn(undefined)}>
      {shown.map((x, i) => (
        <span key={x.id} style={{ zIndex: 4 - i }}
          onMouseEnter={(e) => { const r = e.currentTarget.parentElement!.getBoundingClientRect(); setOn({ i, x: r.left + i * 16 + 12, y: r.top }); }}>
          <TokenIcon t={{ symbol: x.name, icon: x.icon }} z={24} tip={false} />
        </span>
      ))}
      {items.length > 4 && <small>+{items.length - 4}</small>}
      {on && createPortal(<span className="stk-tip" style={{ left: on.x, top: on.y - 7 }}>{shown[on.i]?.name}</span>, document.body)}
    </span>
  );
}
/** The addresses Morpho lists on Monad for these deposit assets. */
export function useMorphoVaults(assets: string[]) {
  const list = [...new Set(assets.map((a) => a.toLowerCase()))].sort();
  return useQuery({
    queryKey: ["morpho-set", list.join()], enabled: list.length > 0, staleTime: 300_000,
    queryFn: async () => new Set((await Promise.all(list.map((a) => fetchJson<{ vaults: { address: string }[] }>(`/monad/api/morpho?asset=${a}`).catch(() => ({ vaults: [] }))))).flatMap((r) => r.vaults.map((v) => v.address.toLowerCase()))),
  });
}
export function Curator({ v }: { v: Vault }) {
  const c = v.curator ?? { name: short(v.owner) };
  return <span className="asset" style={{ gap: 8, display: "inline-flex" }}><TokenIcon t={{ symbol: c.name, icon: c.logoUrl }} z={24} />{c.name}</span>;
}
/** Anyone can create a vault, under any name. This marks the ones that neither Spine nor a known curator stands behind. */
export const Unverified = ({ v }: { v: Vault }) => (isTest(v.address) ? <span className="tag" title="Run by the Spine team to test the market">Test</span> : v.curator || v.listed ? null : <span className="tag" title="Spine does not know who runs this vault">Unverified</span>);
export const Addr = ({ a }: { a?: string }) => (a && !/^0x0{40}$/.test(a) ? <a className="addr" href={`${EXPLORER}/address/${a}`} target="_blank" rel="noreferrer" title={a}>{short(a)}</a> : <span className="mute">Not set</span>);
/** A grey bar the size of one line of text. */
export const Bar = ({ w = 80, h = 14 }: { w?: number | string; h?: number }) => <span className="sk" style={{ width: w, height: h }} />;
/** Table rows while the real ones load. `icon` draws the first cell as a logo with a name and `two` lines. */
export function LoadingRows({ cols, rows = 4, icon = 0, two }: { cols: number; rows?: number; icon?: number; two?: boolean }) {
  return <>{Array.from({ length: rows }, (_, i) => <tr key={i} aria-hidden="true">{Array.from({ length: cols }, (_, k) => <td key={k}>{k === 0 && icon ? <span className="asset"><span className="sk round" style={{ width: icon, height: icon }} /><span className="lines"><Bar w={120} />{two && <Bar w={72} h={12} />}</span></span> : <Bar w={64} />}</td>)}</tr>)}</>;
}
/** Extra actions for a table row, behind one button. The list floats above the page, so the table cannot cut it off. */
export function More({ label, items }: { label: string; items: { text: string; red?: boolean; go: () => void }[] }) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  const btn = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null);
  const shut = () => { setAt(undefined); btn.current?.focus(); };
  useEffect(() => {
    if (!at) return;
    box.current?.querySelector("button")?.focus();
    const out = (e: Event) => { if (!box.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setAt(undefined); }, away = () => setAt(undefined);
    document.addEventListener("pointerdown", out);
    addEventListener("scroll", away, true); addEventListener("resize", away);
    return () => { document.removeEventListener("pointerdown", out); removeEventListener("scroll", away, true); removeEventListener("resize", away); };
  }, [at]);
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); return shut(); }
    const all = [...(box.current?.querySelectorAll("button") ?? [])], i = all.indexOf(document.activeElement as HTMLButtonElement), d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (d) { e.preventDefault(); all[(i + d + all.length) % all.length]?.focus(); }
  };
  return (
    <>
      <button ref={btn} className="dots" aria-label={label} aria-haspopup="menu" aria-expanded={Boolean(at)} onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setAt(at ? undefined : { x: r.right, y: r.bottom + 4 }); }}><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor"><circle cx="3" cy="8" r="1.4" /><circle cx="8" cy="8" r="1.4" /><circle cx="13" cy="8" r="1.4" /></svg></button>
      {at && createPortal(<div ref={box} className="more-menu" role="menu" style={{ left: at.x, top: at.y }} onKeyDown={keys}>{items.map((x) => <button key={x.text} role="menuitem" className={x.red ? "red" : ""} onClick={() => { shut(); x.go(); }}>{x.text}</button>)}</div>, document.body)}
    </>
  );
}
export const Arrow = () => <svg className="arrow" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3.5 4.5 4.5L6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;
/** A vault or market page while it loads: the same blocks at the same size. */
export function Loading({ q, what, side }: { q: { isLoading: boolean; isPending: boolean; error: unknown }; what: string; side?: boolean }) {
  if (q.error) return <section className="page wrap"><div className="card"><div className="empty"><b>{`Could not load ${what}`}</b>{txError(q.error)}</div></div></section>;
  const main = <div className="card"><div className="stats">{[0, 1, 2, 3].map((i) => <div key={i}><small><Bar w={72} h={12} /></small><b><Bar w={96} h={20} /></b></div>)}</div><div className="mhead"><Bar w={88} h={20} /></div><div style={{ height: 252 }} /></div>;
  return (
    <section className="page wrap" aria-busy="true" aria-label={`Loading ${what}`}>
      <span className="back"><Bar w={96} h={16} /></span>
      <div className="dh"><div className="l"><span className="sk round" style={{ width: 44, height: 44 }} /><div className="lines"><Bar w={220} h={28} /><Bar w={160} h={16} /></div></div></div>
      {side ? <div className="split"><div className="mgap">{main}</div><aside><div className="card panel"><Bar w="100%" h={44} /><div style={{ height: 14 }} /><Bar w="100%" h={128} /><div style={{ height: 60 }} /><Bar w="100%" h={42} /></div></aside></div> : main}
    </section>
  );
}
