"use client";
import { useEffect, useState } from "react";
import { useAccount, useConnect, useDisconnect } from "wagmi";
import { useQueryClient } from "@tanstack/react-query";
import { chain, DEFAULT_RPC } from "@/lib/config";
import { asAddress, short } from "@/lib/format";
import { useStore } from "@/lib/store";
import { useSnapshot } from "@/lib/useSnapshot";
import type { VaultSnapshot } from "@/lib/reader";
import { Dashboard } from "@/components/Dashboard";
import { AllocatorPanel, CuratorPanel, OwnerPanel, SentinelPanel } from "@/components/panels";
import { DeployPanel } from "@/components/Deploy";
import { QueuePanel } from "@/components/Queue";
import { Badge, Button, Input, Note } from "@/components/ui";

const TABS = ["Dashboard", "Curator", "Allocator", "Sentinel", "Owner", "Deploy & markets"] as const;
type Tab = (typeof TABS)[number];

function rolesOf(snap: VaultSnapshot | undefined, a?: string) {
  if (!snap || !a) return [];
  const l = a.toLowerCase();
  const r: string[] = [];
  if (snap.owner?.toLowerCase() === l) r.push("Owner");
  if (snap.curator?.toLowerCase() === l) r.push("Curator");
  if (snap.allocators.some((x) => x.toLowerCase() === l)) r.push("Allocator");
  if (snap.sentinels.some((x) => x.toLowerCase() === l)) r.push("Sentinel");
  return r;
}

export default function Home() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const { address, isConnected } = useAccount();
  const { connect, connectors, isPending, error: connectError } = useConnect();
  const { disconnect } = useDisconnect();
  const vault = useStore((s) => s.vault);
  const setVault = useStore((s) => s.setVault);
  const recent = useStore((s) => s.recentVaults);
  const fromBlocks = useStore((s) => s.fromBlocks);
  const setFromBlock = useStore((s) => s.setFromBlock);
  const [vaultIn, setVaultIn] = useState("");
  const [tab, setTab] = useState<Tab>("Dashboard");
  const [showSettings, setShowSettings] = useState(false);
  const { snap, isLoading, error, progress, isFetching } = useSnapshot();
  const qc = useQueryClient();
  useEffect(() => setVaultIn(vault ?? ""), [vault]);

  if (!mounted) return null;
  const roles = rolesOf(snap, address);
  const needsVault = tab !== "Deploy & markets";

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <b>Curator Console</b>
          <span className="muted">Morpho Vault V2 · RISE ({chain.id})</span>
        </div>
        <div className="vault-picker">
          <Input value={vaultIn} onChange={(e) => setVaultIn(e.target.value)} placeholder="Vault address 0x…" spellCheck={false} list="recent-vaults" invalid={vaultIn.length > 0 && !asAddress(vaultIn)} />
          <datalist id="recent-vaults">{recent.map((r) => <option key={r} value={r} />)}</datalist>
          <Button kind="primary" disabled={!asAddress(vaultIn)} onClick={() => setVault(asAddress(vaultIn))}>Open</Button>
          {vault && <Button kind="ghost" onClick={() => qc.invalidateQueries()}>{isFetching ? "Refreshing…" : "Refresh"}</Button>}
          <Button kind="ghost" onClick={() => setShowSettings((s) => !s)}>Settings</Button>
        </div>
        <div className="wallet">
          {isConnected ? (
            <>
              {roles.map((r) => <Badge key={r} tone="ok">{r}</Badge>)}
              <span className="mono">{short(address)}</span>
              <Button kind="ghost" onClick={() => disconnect()}>Disconnect</Button>
            </>
          ) : (
            <Button kind="primary" disabled={isPending} onClick={() => connectors[0] && connect({ connector: connectors[0], chainId: chain.id })}>
              {isPending ? "Connecting…" : "Connect wallet"}
            </Button>
          )}
        </div>
      </header>
      {connectError && <Note tone="danger">{connectError.message}</Note>}
      {showSettings && (
        <div className="settings">
          <p className="small">RPC: <code>{DEFAULT_RPC}</code> (set NEXT_PUBLIC_RISE_RPC to change)</p>
          {vault && (
            <p className="small">
              History scan starts at block{" "}
              <input className="input inline" value={fromBlocks[vault.toLowerCase()] ?? ""} onChange={(e) => setFromBlock(vault, e.target.value.replace(/\D/g, ""))} placeholder="auto" />{" "}
              Use the vault&apos;s deployment block if automatic detection fails.
            </p>
          )}
        </div>
      )}

      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>{t}</button>
        ))}
      </nav>

      <div className="layout">
        <main>
          {needsVault && !vault && <Note>Open a vault above, or create one in Deploy &amp; markets.</Note>}
          {needsVault && vault && isLoading && <p className="muted">{progress || "Loading vault…"}</p>}
          {needsVault && error && <Note tone="danger">{(error as Error).message}</Note>}
          {snap && snap.vault.toLowerCase() !== vault?.toLowerCase() && null}
          {tab === "Dashboard" && snap && <Dashboard snap={snap} />}
          {tab === "Curator" && snap && <CuratorPanel snap={snap} />}
          {tab === "Allocator" && snap && <AllocatorPanel snap={snap} />}
          {tab === "Sentinel" && snap && <SentinelPanel snap={snap} />}
          {tab === "Owner" && snap && <OwnerPanel snap={snap} />}
          {tab === "Deploy & markets" && <DeployPanel snap={snap} />}
        </main>
        <QueuePanel vault={vault} />
      </div>
    </div>
  );
}
