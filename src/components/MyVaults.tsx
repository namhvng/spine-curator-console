"use client";
import { useEffect, useMemo } from "react";
import type { Address } from "viem";
import { useApi } from "@/lib/api";
import { fmtAmount, short } from "@/lib/format";
import { Ic } from "./spine/kit";
import { Badge, Button, Card } from "./ui";

type Row = { address: Address; roles: string[]; name: string; symbol: string; assetSymbol: string; decimals: number; totalAssets?: string; listed: boolean };

/** Every Vault V2 on RISE where the connected wallet holds a role. */
export function MyVaults({ account, current, onOpen }: { account?: Address; current?: Address; onOpen: (a: Address) => void }) {
  const { data, error, loading: isLoading } = useApi<{ vaults: Row[]; scanned: number }>(account ? `/api/my-vaults?account=${account}` : undefined, 60_000);
  const rows = useMemo(() => data?.vaults ?? [], [data]);
  // Open the first one automatically when nothing is open yet.
  useEffect(() => {
    if (!current && rows.length > 0) onOpen(rows[0].address);
  }, [current, rows, onOpen]);

  if (!account) return <Card title="Your vaults"><p className="muted">Connect a wallet to see every vault where it is owner, curator, allocator or sentinel.</p></Card>;
  return (
    <Card title={<>Your vaults {rows.length > 0 && <span className="muted small">{rows.length} of {data?.scanned} vaults on RISE</span>}</>}>
      {isLoading && <p className="muted">Checking every Vault V2 on RISE for roles held by {short(account)}…</p>}
      {error && <p className="danger small">Couldn&apos;t load your vaults: {(error as Error).message}</p>}
      {data && rows.length === 0 && <p className="muted">{short(account)} has no role on any of the {data.scanned} Vault V2s on RISE. Paste a vault address below, or create one in Deploy &amp; markets.</p>}
      {rows.length > 0 && (
        <table className="table">
          <thead><tr><th>Vault</th><th>Total assets</th><th>Your roles</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => {
              const open = current?.toLowerCase() === r.address.toLowerCase();
              return (
                <tr key={r.address} className={open ? "sel" : undefined}>
                  <td>
                    <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}><Ic s={r.assetSymbol} z={22} /> <b>{r.name || "(unnamed)"}</b> <span className="muted small">{r.symbol}</span></span>
                    <div className="muted small">{short(r.address)}{r.listed && " · listed on Earn"}</div>
                  </td>
                  <td>{r.totalAssets !== undefined ? `${fmtAmount(BigInt(r.totalAssets), r.decimals)} ${r.assetSymbol}` : "—"}</td>
                  <td><span className="roles">{r.roles.map((x) => <Badge key={x} tone="ok">{x}</Badge>)}</span></td>
                  <td style={{ textAlign: "right" }}>{open ? <span className="tag g">Viewing</span> : <Button kind="primary" onClick={() => onOpen(r.address)}>Open</Button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Card>
  );
}
