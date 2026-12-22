"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useAccount, useConnect } from "wagmi";
import { useWalletActions } from "@/lib/wallet";
import { NetBox } from "@/components/spine/kit";
import { useQueryClient } from "@tanstack/react-query";
import { DEFAULT_RPC } from "@/lib/config";
import { asAddress, short } from "@/lib/format";
import { useStore } from "@/lib/store";
import { useSnapshot } from "@/lib/useSnapshot";
import type { VaultSnapshot } from "@/lib/reader";
import { Dashboard } from "@/components/Dashboard";
import { CuratorPanel, OwnerPanel, SentinelPanel } from "@/components/panels";
import { AllocatorPanel } from "@/components/Allocator";
import { TimelocksPanel, pendingCounts } from "@/components/Timelocks";
import { MyVaults } from "@/components/MyVaults";
import { DeployPanel } from "@/components/Deploy";
import { NewVaultButton } from "@/components/NewVault";
import { QueuePanel } from "@/components/Queue";
import { Badge, Button, Input, Note } from "@/components/ui";

const TABS = ["Dashboard", "Timelocks", "Curator", "Allocator", "Sentinel", "Owner", "Markets & setup"] as const;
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

export default function CuratorPage() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const { address, isConnected } = useAccount();
  const { error: connectError } = useConnect();
  const { disconnect } = useWalletActions();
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
  const pc = pendingCounts(snap);
  const needsVault = tab !== "Markets & setup";

  return (
    <div className="wrap console">
      <div className="ph">
        <div>
          <h1>
            Curator console {roles.map((r) => <Badge key={r} tone="ok">{r}</Badge>)}
          </h1>
          <p>Deploy, configure and run a Morpho Vault V2 on RISE.{isConnected ? ` Connected as ${short(address)}.` : " Connect the curator, allocator or owner wallet to act."}</p>
        </div>
        <NetBox />
      </div>
      <div className="ctl">
        <Input value={vaultIn} onChange={(e) => setVaultIn(e.target.value)} placeholder="Vault address 0x…" spellCheck={false} list="recent-vaults" invalid={vaultIn.length > 0 && !asAddress(vaultIn)} />
        <datalist id="recent-vaults">{recent.map((r) => <option key={r} value={r} />)}</datalist>
        <Button disabled={!asAddress(vaultIn)} onClick={() => setVault(asAddress(vaultIn))}>Open</Button>
        <NewVaultButton onCreated={(v) => { setVault(v); setTab("Dashboard"); }} />
        {vault && <Button onClick={() => qc.invalidateQueries()}>{isFetching ? "Refreshing…" : "Refresh"}</Button>}
        {vault && <Link className="btn" style={{ display: "inline-flex", alignItems: "center" }} href={`/vault/${vault}`}>User view</Link>}
        <Button kind="ghost" onClick={() => setShowSettings((s) => !s)}>Settings</Button>
        {isConnected && <Button kind="ghost" onClick={() => disconnect()}>Disconnect</Button>}
      </div>
      {connectError && <Note tone="danger">{connectError.message}</Note>}
      <MyVaults account={isConnected ? address : undefined} current={vault} onOpen={setVault} />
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

      <nav className="tabs console-tabs">
        {TABS.map((t) => (
          <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
            {t}
            {t === "Timelocks" && pc.ready > 0 && <span className="tab-count ok" title="Ready to accept">{pc.ready}</span>}
            {t === "Timelocks" && pc.waiting > 0 && <span className="tab-count" title="Waiting for timelock">{pc.waiting}</span>}
          </button>
        ))}
      </nav>

      <div className="layout">
        <div className="console-main">
          {needsVault && !vault && <Note>Pick one of your vaults above, paste a vault address, or create one with + New vault.</Note>}
          {needsVault && vault && isLoading && <p className="muted">{progress || "Loading vault…"}</p>}
          {needsVault && error && <Note tone="danger">{(error as Error).message}</Note>}
          {snap && snap.vault.toLowerCase() !== vault?.toLowerCase() && null}
          {tab === "Dashboard" && snap && <Dashboard snap={snap} />}
          {snap && isConnected && <RoleNote tab={tab} roles={roles} snap={snap} />}
          {tab === "Timelocks" && snap && <TimelocksPanel snap={snap} />}
          {tab === "Curator" && snap && <CuratorPanel snap={snap} goTimelocks={() => setTab("Timelocks")} />}
          {tab === "Allocator" && snap && <AllocatorPanel snap={snap} />}
          {tab === "Sentinel" && snap && <SentinelPanel snap={snap} />}
          {tab === "Owner" && snap && <OwnerPanel snap={snap} />}
          {tab === "Markets & setup" && <DeployPanel snap={snap} />}
        </div>
        <QueuePanel vault={vault} />
      </div>
    </div>
  );
}

/** Tells the user up front when the connected wallet can't send this tab's actions. */
function RoleNote({ tab, roles, snap }: { tab: Tab; roles: string[]; snap: VaultSnapshot }) {
  const noCurator = !snap.curator || /^0x0+$/i.test(snap.curator);
  if (noCurator && (tab === "Curator" || tab === "Allocator" || tab === "Timelocks")) {
    return <Note tone="warn">This vault has no curator yet, so curator actions will fail. Set one in Markets &amp; setup (Roles) or the Owner tab.</Note>;
  }
  const need: Partial<Record<Tab, string[]>> = { Curator: ["Curator"], Allocator: ["Allocator"], Owner: ["Owner"], Sentinel: ["Sentinel", "Curator"] };
  const req = need[tab];
  if (!req || req.some((r) => roles.includes(r))) return null;
  return <Note tone="warn">Your wallet isn&apos;t {req.length > 1 ? `a ${req.join(" or ")}` : `the ${req[0].toLowerCase()}`} of this vault. You can still prepare actions here and send them from the wallet or Safe that is.</Note>;
}
