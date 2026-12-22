"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { isAddress } from "viem";
import { isListedVault, ONLY_LISTED, useVaults } from "@/lib/useLending";
import { vaultApy, vaultLiquidity } from "@/lib/user";
import { useStore } from "@/lib/store";
import type { VaultSnapshot } from "@/lib/reader";
import { CuratorCell, Empty, fa, Ic, isStable, NetBox, pct, Stats, tok, usd } from "@/components/spine/kit";
import { SearchBox } from "@/components/spine/bits";

const usdOf = (v: VaultSnapshot, x: bigint) => (isStable(v.asset.symbol) ? usd(tok(x, v.asset.decimals)) : "");

export default function EarnPage() {
  const router = useRouter();
  const { vaults, configured, loading, errors } = useVaults();
  const addUserVault = useStore((s) => s.addUserVault);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState("");

  const qs = q.toLowerCase();
  const rows = vaults.filter((v) => !qs || `${v.name} ${v.symbol} ${v.asset.symbol} ${v.markets.map((m) => m.collateral.symbol).join(" ")}`.toLowerCase().includes(qs));
  const stableTotal = (f: (v: VaultSnapshot) => bigint) => vaults.filter((v) => isStable(v.asset.symbol)).reduce((s, v) => s + tok(f(v), v.asset.decimals), 0);
  const best = [...vaults].sort((a, b) => vaultApy(b).net - vaultApy(a).net)[0];
  const strategies = new Set(vaults.flatMap((v) => v.caps.filter((c) => c.kind === "market" && c.absoluteCap > BigInt(0)).map((c) => c.id)));

  const go = () => {
    const a = open.trim();
    if (!isAddress(a)) return;
    addUserVault(a);
    router.push(`/vault/${a}`);
  };

  return (
    <section className="page wrap">
      <div className="ph">
        <div>
          <h1>
            Lending markets <span className="badge">{vaults.length} vault{vaults.length === 1 ? "" : "s"}</span>
          </h1>
          <p>Compare curated vaults by strategy, liquidity, and net yield.</p>
        </div>
        <NetBox />
      </div>
      <div className="card">
        <Stats
          items={[
            ["Total deposits", usd(stableTotal((v) => v.totalAssets)), `Across ${vaults.length} vault${vaults.length === 1 ? "" : "s"}`],
            ["Available liquidity", usd(stableTotal(vaultLiquidity)), "Withdrawable now"],
            ["Best APY", best && vaultApy(best).net > 0 ? pct(vaultApy(best).net) : "--", best && vaultApy(best).net > 0 ? best.name : "No yield yet", "v"],
            ["Active strategies", strategies.size, "Markets with a cap"],
          ]}
        />
        <div className="tbar">
          <SearchBox value={q} onChange={setQ} placeholder="Search vault or asset" label="Search vaults" />
          <span className="pager">
            Showing {rows.length} <i>‹ Previous</i> 1 / 1 <i>Next ›</i>
          </span>
        </div>
        <div className="scroll">
          <table className="tb stack la">
            <thead>
              <tr>
                {["Vault / Asset", "Curator", "Collateral", "Total deposits", "Liquidity", "Net APY"].map((h) => <th key={h}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((v) => {
                const href = `/vault/${v.vault}`;
                const colls = [...new Set(v.markets.filter((m) => m.vaultSupply > BigInt(0) || v.caps.some((c) => c.idData === m.capIdData && c.absoluteCap > BigInt(0))).map((m) => m.collateral.symbol))];
                const liq = vaultLiquidity(v);
                return (
                  <tr key={v.vault} className="lnk" onClick={() => router.push(href)}>
                    <td data-l="Vault / Asset">
                      <Link className="asset" href={href} onClick={(e) => e.stopPropagation()}>
                        <Ic s={v.asset.symbol} />
                        <div>
                          {v.name || "Unnamed vault"}
                          <small>
                            {v.asset.symbol} · {v.symbol}
                          </small>
                        </div>
                      </Link>
                    </td>
                    <td data-l="Curator"><CuratorCell listed={isListedVault(v.vault)} curator={v.curator} /></td>
                    <td data-l="Collateral">
                      <span className="ics">{colls.length ? colls.map((c) => <Ic key={c} s={c} z={24} />) : "—"}</span>
                    </td>
                    <td data-l="Total deposits">
                      {fa(v.totalAssets, v.asset.decimals, v.asset.symbol)}
                      <br />
                      <small className="mute">{usdOf(v, v.totalAssets)}</small>
                    </td>
                    <td data-l="Liquidity">
                      {fa(liq, v.asset.decimals, v.asset.symbol)}
                      <br />
                      <small className="mute">{usdOf(v, liq)}</small>
                    </td>
                    <td data-l="Net APY" className="green">{pct(vaultApy(v).net)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && (
            <Empty>
              <b>{loading ? "Loading vaults…" : configured === 0 ? "No vaults listed yet." : "No vaults found."}</b>
              {loading ? "" : configured === 0 ? "Open a Morpho vault on RISE by its address below." : "Try another search, or open a vault by address below."}
            </Empty>
          )}
        </div>
        {errors.map((e) => (
          <p key={e.address} className="err" style={{ padding: "0 16px" }}>
            {e.address.slice(0, 10)}…: {e.message}
          </p>
        ))}
        {!ONLY_LISTED && (
        <div className="open-by">
          <input value={open} onChange={(e) => setOpen(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} placeholder="Open a vault by address 0x…" spellCheck={false} aria-label="Vault address" />
          <button className="sbtn" disabled={!isAddress(open.trim())} onClick={go}>
            Open vault
          </button>
        </div>
        )}
      </div>
      <p className="mute" style={{ fontSize: 13, marginTop: 12 }}>
        Morpho Vault V2 on RISE. Deposits go to the vault&apos;s liquidity market; the curator&apos;s caps decide where the rest can be lent.
      </p>
    </section>
  );
}
