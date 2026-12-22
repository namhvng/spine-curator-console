"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { decodeEventLog, encodeFunctionData, isAddress, type Address } from "viem";
import { useAccount } from "wagmi";
import { Kv, nf } from "@/components/spine/kit";
import { Addr, Net, Steps, TokenIcon, txError, useBackend, useClient, useGate, useMonad, useNow, useRun } from "@/monad/app";
import { A, ASSETS, DEBT_FEED_HEARTBEAT, factoryAbi, feedStale, MAX_DELAY_DEFAULT, readFeeds, readTokens, span } from "@/monad/core";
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
  const [f, setF] = useState({ name: "", symbol: "", owner: "", asset: "", feed: "", days: String(MAX_DELAY_DEFAULT / 86400) });
  // A setup link can fill the form: ?name=&symbol=&asset=AUSD&route=0x…:34,0x…:33. It never sets an owner: that is the connected wallet.
  const [link, setLink] = useState<{ route: string }>();
  useEffect(() => {
    const q = new URLSearchParams(location.search), t = ASSETS.find((x) => x.label === q.get("asset")?.toUpperCase());
    if (!q.get("name") && !t) return;
    setF((x) => ({ ...x, name: q.get("name")?.slice(0, 60) ?? "", symbol: q.get("symbol")?.slice(0, 20) ?? "", ...(t && { asset: t.address, feed: t.feed }) }));
    setLink({ route: q.get("route") ?? "" });
  }, []);
  useEffect(() => { if (link && address) setF((x) => (x.owner ? x : { ...x, owner: address })); }, [link, address]);
  const [dry, setDry] = useState("");
  const set = (k: keyof typeof f) => (v: string) => { setF((x) => ({ ...x, [k]: v })); setDry(""); };
  const okAsset = isAddress(f.asset), okFeed = isAddress(f.feed), okOwner = isAddress(f.owner);
  const info = useQuery({
    queryKey: ["create", f.asset, f.feed, f.owner], enabled: okAsset,
    queryFn: async () => {
      const [t, [p], code] = await Promise.all([readTokens(client, [f.asset as Address], backend), okFeed ? readFeeds(client, [{ address: f.feed as Address, heartbeat: DEBT_FEED_HEARTBEAT }]) : [undefined], okOwner ? client.getCode({ address: f.owner as Address }) : undefined]);
      return { token: t[f.asset.toLowerCase()], feed: p, contract: Boolean(code && code !== "0x") };
    },
  });
  const pick = (a: (typeof ASSETS)[number]) => { setF((x) => ({ ...x, asset: a.address, feed: a.feed })); setDry(""); };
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
        router.push(link?.route ? `/monad/vaults/${e.args.spineVaultAddress}?route=${encodeURIComponent(link.route)}#routing` : `/monad/vaults/launch?vault=${e.args.spineVaultAddress}`);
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
            <F label="Vault name" placeholder="e.g. AUSD Vault" value={f.name} onChange={set("name")} /><F label="Share token symbol" placeholder="e.g. spAUSD" value={f.symbol} onChange={set("symbol")} />
            <F wide label="Owner" value={f.owner} onChange={set("owner")} placeholder="0x… your Safe on Monad" bad={addrBad(f.owner)} hint={okOwner && info.data ? (info.data.contract ? "✓ This is a contract, such as a Safe." : "This is a single-key wallet. Use a Safe for a real launch.") : address ? <button className="link" onClick={() => set("owner")(address)}>Use my connected wallet</button> : "Can be a Safe, even if another wallet sends this transaction."} />
            <div className="wide"><span>Deposit asset</span><div className="tl-buttons" style={{ margin: 0 }}>{ASSETS.map((t) => <button key={t.address} aria-pressed={t.address === f.asset} className={`btn ${t.address === f.asset ? "btn-primary" : ""}`} onClick={() => pick(t)}><span className="asset" style={{ gap: 6 }}><TokenIcon t={{ symbol: t.label, icon: t.iconUrl }} z={18} />{t.label}</span></button>)}</div></div>
            <F label="Longest delay allowed" unit="days" value={f.days} onChange={set("days")} bad={!(delay > 0) && "Enter a number of days"} hint="Limits every timelock, for good. It cannot be changed later." />
          </div>
        </div>
        <aside className="card panel">
          <Kv k="Asset" v={info.data ? <>{info.data.token.symbol} <Addr a={f.asset} /></> : "—"} /><Kv k="Price feed" v={p ? <>{p.description} <Addr a={f.feed} /></> : "—"} /><Kv k="Price" v={p?.price ? `$${nf(p.price, 4)}` : !f.asset ? "—" : info.isFetching ? "Reading…" : "No price"} />
          <Kv k="Updated" v={p?.updatedAt ? <span className={feedStale(p, now) ? "red" : ""}>{span(Math.max(1, now - p.updatedAt))} ago</span> : "—"} /><Kv k="Price may be up to" v={`${DEBT_FEED_HEARTBEAT / 3600} hours old`} /><Kv k="Factory" v={<Addr a={A.factory} />} />
          <button className="go sec" style={ready ? { background: "var(--vbg)", color: "var(--vio)" } : undefined} disabled={!ready} onClick={test}>Dry run</button>
          {dry && <p className={`small ${dry[0] === "✓" ? "green" : dry[0] === "✕" ? "red" : "mute"}`}>{dry}</p>}
          <button className="go" disabled={gate.ready && (!ready || r.busy)} onClick={gate.ready ? go : gate.act}>{gate.ready ? (r.busy ? "Working…" : "Create vault") : gate.label}</button>
          <Steps r={r} />
        </aside>
      </div>
    </section>
  );
}
