"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAccount } from "wagmi";
import { useState } from "react";
import { SearchBox } from "@/components/spine/bits";
import { Empty, fa, nf } from "@/components/spine/kit";
import { Addr, Arrow, Curator, LoadingRows, TokenIcon, Unverified, useVaults, VaultTabs } from "@/monad/app";

export default function Vaults() {
  const router = useRouter();
  const { address } = useAccount();
  const { data, isPending } = useVaults(true);
  const [q, setQ] = useState("");
  const mine = (o: string) => Boolean(address && o?.toLowerCase() === address.toLowerCase());
  const rows = (data?.vaults ?? []).filter((v) => `${v.name} ${v.symbol} ${v.asset.symbol} ${v.address} ${v.owner}`.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => Number(mine(b.owner)) - Number(mine(a.owner)));
  return (
    <section className="page wrap">
      <div className="ph"><h1>Vaults</h1><div className="acts"><Link className="btn btn-primary" href="/monad/vaults/create">Create vault</Link></div></div>
      <VaultTabs />
      <div className="card">
        <div className="tbar"><SearchBox value={q} onChange={setQ} placeholder="Search name, asset or owner" label="Search vaults" /></div>
        <div className="scroll"><table className="tb stack la"><thead><tr>{["Vault", "Curator", "Owner", "Total deposits", "Lent out", ""].map((h, i) => <th key={i}>{h}</th>)}</tr></thead><tbody>
          {isPending && <LoadingRows cols={6} icon={32} two />}
          {rows.map((v) => <tr key={v.address} className="lnk" onClick={() => router.push(`/monad/vaults/${v.address}`)}>
            <td><Link className="asset" href={`/monad/vaults/${v.address}`} onClick={(e) => e.stopPropagation()}><TokenIcon t={v.asset} /><div>{v.name} <Unverified v={v} /><small>{v.symbol}</small></div></Link></td>
            <td data-l="Curator"><Curator v={v} /></td><td data-l="Owner" onClick={(e) => e.stopPropagation()}>{mine(v.owner) ? "You" : <Addr a={v.owner} />}</td>
            <td data-l="Total deposits">{fa(v.totalAssets, v.asset.decimals, v.asset.symbol)}</td><td data-l="Lent out">{v.totalAssets > BigInt(0) ? `${nf((Number(v.totalDebt) / Number(v.totalAssets)) * 100, 1)}%` : "—"}</td><td><Arrow /></td>
          </tr>)}
        </tbody></table>{!rows.length && !isPending && <Empty><b>No vaults found.</b></Empty>}</div>
      </div>
    </section>
  );
}
