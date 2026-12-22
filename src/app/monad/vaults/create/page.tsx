"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { decodeEventLog, encodeFunctionData, isAddress, type Address } from "viem";
import { useAccount } from "wagmi";
import { Kv, nf } from "@/components/spine/kit";
import { Addr, fetchJson, Net, Steps, TokenIcon, txError, useBackend, useClient, useGate, useMonad, useNow, useRun } from "@/monad/app";
import { A, DEBT_FEED_HEARTBEAT, factoryAbi, feedStale, MAX_DELAY_DEFAULT, readFeeds, readTokens, span } from "@/monad/core";
import { addrBad, F, num } from "@/monad/form";

export default function Create() {
  const router = useRouter();
  const client = useClient();
  const { address } = useAccount();
  const { data: backend } = useBackend();
  const open = useMonad((s) => s.open);
  const now = useNow();
  const gate = useGate();
  const r = useRun();
  const [f, setF] = useState({ name: "SharpByte AUSD", symbol: "sbfAUSD", owner: "", asset: A.ausd as string, feed: A.ausdFeed as string, days: String(MAX_DELAY_DEFAULT / 86400) });
  const [dry, setDry] = useState("");
  const set = (k: keyof typeof f) => (v: string) => { setF((x) => ({ ...x, [k]: v })); setDry(""); };
  useEffect(() => { if (address) setF((x) => (x.owner ? x : { ...x, owner: address })); }, [address]);
  const okAsset = isAddress(f.asset), okFeed = isAddress(f.feed), okOwner = isAddress(f.owner);
  const info = useQuery({
    queryKey: ["create", f.asset, f.feed, f.owner], enabled: okAsset,
    queryFn: async () => {
      const [t, [p], code] = await Promise.all([readTokens(client, [f.asset as Address], backend), okFeed ? readFeeds(client, [{ address: f.feed as Address, heartbeat: DEBT_FEED_HEARTBEAT }]) : [undefined], okOwner ? client.getCode({ address: f.owner as Address }) : undefined]);
      return { token: t[f.asset.toLowerCase()], feed: p, contract: Boolean(code && code !== "0x") };
    },
  });
  const pick = async (a: string) => {
    set("asset")(a);
    const j = await fetchJson<{ oracles: { address: string }[] }>(`/monad/api/spine?kind=oracle&address=${a}`).catch(() => ({ oracles: [] }));
    set("feed")(j.oracles[0]?.address ?? "");
  };
  const delay = Math.round(num(f.days) * 86400);
  const ready = f.name.trim() && f.symbol.trim() && okAsset && okFeed && okOwner && delay > 0 && info.data?.feed?.price;
  const data = () => encodeFunctionData({ abi: factoryAbi, functionName: "createSpineVault", args: [f.owner as Address, f.asset as Address, f.name.trim(), f.symbol.trim(), { priceFeed: f.feed as Address, heartbeat: DEBT_FEED_HEARTBEAT }, BigInt(delay)] });
  const test = async () => { setDry("Checking…"); setDry(await client.call({ account: address ?? (f.owner as Address), to: A.factory, data: data() }).then(() => "✓ Would succeed. Nothing was sent.", (e) => `✕ ${txError(e)}`)); };
  const go = () => r.run([{ label: `Create ${f.name}`, to: A.factory, data: data() }], async (_i, hash) => {
    const rc = await client.getTransactionReceipt({ hash });
    for (const l of rc.logs) {
      if (l.address.toLowerCase() !== A.factory.toLowerCase()) continue;
      try {
        const e = decodeEventLog({ abi: factoryAbi, data: l.data, topics: l.topics });
        open(e.args.spineVaultAddress);
        router.push(`/monad/launch?vault=${e.args.spineVaultAddress}`);
      } catch { /* another event */ }
    }
  });
  const p = info.data?.feed;
  return (
    <section className="page wrap">
      <Link className="back" href="/monad/vaults">← Vaults</Link>
      <div className="ph"><div><h1>Create vault</h1><p>Creates the vault and its borrowing controller in one transaction.</p></div><Net /></div>
      <div className="split">
        <div className="card">
          <div className="mform">
            <F label="Vault name" value={f.name} onChange={set("name")} /><F label="Share token symbol" value={f.symbol} onChange={set("symbol")} />
            <F wide label="Owner" value={f.owner} onChange={set("owner")} placeholder="0x… your Safe on Monad" bad={addrBad(f.owner)} hint={okOwner && info.data ? (info.data.contract ? "✓ This is a contract, such as a Safe." : "This is a single-key wallet. Use a Safe for a real launch.") : "Can be a Safe, even if another wallet sends this transaction."} />
            <div className="wide"><span>Deposit asset</span><div className="tl-buttons" style={{ margin: 0 }}>{(backend?.tokens ?? []).filter((t) => !/^PT-/.test(t.symbol)).map((t) => <button key={t.address} className={`btn ${t.address.toLowerCase() === f.asset.toLowerCase() ? "btn-primary" : ""}`} onClick={() => pick(t.address)}><span className="asset" style={{ gap: 6 }}><TokenIcon t={{ symbol: t.symbol, icon: t.iconUrl }} z={18} />{t.symbol}</span></button>)}</div></div>
            <F wide label="Asset address" value={f.asset} onChange={set("asset")} bad={addrBad(f.asset)} /><F wide label="Asset price feed" value={f.feed} onChange={set("feed")} bad={addrBad(f.feed)} />
            <F label="Longest delay allowed" unit="days" value={f.days} onChange={set("days")} bad={!(delay > 0) && "Enter a number of days"} hint="Limits every timelock, for good. It cannot be changed later." />
          </div>
        </div>
        <aside className="card panel">
          <Kv k="Asset" v={info.data?.token.symbol ?? "—"} /><Kv k="Feed" v={p?.description ?? "—"} /><Kv k="Price" v={p?.price ? `$${nf(p.price, 4)}` : info.isFetching ? "Reading…" : "No price"} />
          <Kv k="Updated" v={p?.updatedAt ? <span className={feedStale(p, now) ? "red" : ""}>{span(Math.max(1, now - p.updatedAt))} ago</span> : "—"} /><Kv k="Heartbeat" v={span(DEBT_FEED_HEARTBEAT)} /><Kv k="Factory" v={<Addr a={A.factory} />} />
          <button className="go sec" style={{ background: "var(--vbg)", color: "var(--vio)" }} disabled={!ready} onClick={test}>Dry run</button>
          {dry && <p className={`small ${dry[0] === "✓" ? "green" : dry[0] === "✕" ? "red" : "mute"}`}>{dry}</p>}
          <button className="go" disabled={gate.ready && (!ready || r.busy)} onClick={gate.ready ? go : gate.act}>{gate.ready ? (r.busy ? "Working…" : "Create vault") : gate.label}</button>
          <Steps r={r} />
        </aside>
      </div>
    </section>
  );
}
