"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueries } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { Empty, fa, nf, pct, Stats, tok, usd } from "@/components/spine/kit";
import { useWalletActions } from "@/lib/wallet";
import { LoadingRows, TokenIcon, useClient, useNow, useVaults } from "@/monad/app";
import { health, presentValue, readAccount, type Account } from "@/monad/core";

export default function Portfolio() {
  const { address, status } = useAccount();
  const joining = useWalletActions().connecting || status === "connecting" || status === "reconnecting";
  const router = useRouter();
  const client = useClient();
  const now = useNow();
  const { data, isPending } = useVaults(true, true, true);
  const vaults = data?.vaults ?? [];
  const mine = useQueries({ queries: vaults.map((v) => ({ queryKey: ["me", v.address, address, v.readAt], enabled: Boolean(address), retry: 3, placeholderData: (p: Account | undefined) => p, queryFn: () => readAccount(client, v, address!) })) });
  const got = vaults.flatMap((v, i) => (address && mine[i]?.data?.address === address ? [{ v, a: mine[i].data! }] : []));
  const lends = got.filter((x) => x.a.shares > BigInt(0));
  const loans = got.flatMap(({ v, a }) => a.positions.map((p) => ({ v, a, p, c: v.collaterals.find((c) => c.token.address.toLowerCase() === p.collateral.toLowerCase())! })));
  const $ = (v: (typeof vaults)[number], x: bigint) => tok(x, v.asset.decimals) * (v.debtFeed.price ?? 0);
  const wait = isPending || mine.some((m) => m.isLoading);
  const missed = Boolean(address) && (Boolean(data?.failed) || mine.some((m) => m.isError));
  const busy = Boolean(address) && wait && !missed;
  const none = (what: string) => <Empty><b>{!address && joining ? "Loading…" : !address ? "Connect a wallet to see your positions." : wait ? "Loading…" : missed ? "Could not read everything from Monad. Reload to try again." : what}</b></Empty>;
  const sum = (x: string) => (address && (wait || missed) && !got.length ? "…" : x);
  return (
    <section className="page wrap">
      <div className="ph"><h1>Portfolio</h1></div>
      <div className="mgap">
        <div className="card"><Stats items={[["Deposited", sum(usd(lends.reduce((s, x) => s + $(x.v, x.a.shareValue), 0)))], ["Borrowed", sum(usd(loans.reduce((s, x) => s + $(x.v, presentValue(x.p.debt, x.p.rate, x.p.maturity, now)), 0)))]]} /></div>
        <div className="card"><div className="mhead"><h2>Deposits</h2></div>{lends.length || busy ? <div className="scroll"><table className="tb stack la"><thead><tr><th>Vault</th><th>Value</th><th>Shares</th></tr></thead><tbody>{!lends.length && <LoadingRows cols={3} rows={1} icon={24} />}{lends.map(({ v, a }) => <tr key={v.address} className="lnk" onClick={() => router.push(`/monad/lend/${v.address}`)}><td><Link className="asset" href={`/monad/lend/${v.address}`} onClick={(e) => e.stopPropagation()}><TokenIcon t={v.asset} z={24} />{v.name}</Link></td><td data-l="Value">{fa(a.shareValue, v.asset.decimals, v.asset.symbol)}</td><td data-l="Shares">{nf(tok(a.shares, v.decimals), 4)}</td></tr>)}</tbody></table></div> : none("No deposits yet.")}</div>
        <div className="card"><div className="mhead"><h2>Loans</h2></div>{loans.length || busy ? <div className="scroll"><table className="tb stack la"><thead><tr><th>Market</th><th>Rate</th><th>To repay today</th><th>Owed at maturity</th><th>Maturity</th><th>LTV</th></tr></thead><tbody>{!loans.length && <LoadingRows cols={6} rows={1} icon={24} />}{loans.map(({ v, a, p, c }, i) => { const h = health(v, a, c, now); const href = `/monad/borrow/${v.address}/${p.collateral.toLowerCase()}-${p.maturity}`; return <tr key={i} className="lnk" onClick={() => router.push(href)}><td><Link className="asset" href={href} onClick={(e) => e.stopPropagation()}><TokenIcon t={c.token} z={24} />{c.token.symbol} / {v.asset.symbol}</Link></td><td data-l="Rate">{p.rate / 100}%</td><td data-l="To repay today">{fa(presentValue(p.debt, p.rate - p.earlyExit, p.maturity, now), v.asset.decimals, v.asset.symbol)}</td><td data-l="At maturity">{fa(p.debt, v.asset.decimals, v.asset.symbol)}</td><td data-l="Maturity">{new Date(p.maturity * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}{p.maturity <= now && <span className="tag r">Past due</span>}</td><td data-l="LTV" className={h.ltv * 10000 > c.softLltv ? "red" : ""}>{pct(h.ltv, 1)} / {c.lltv / 100}%</td></tr>; })}</tbody></table></div> : none("No loans yet.")}</div>
      </div>
    </section>
  );
}
