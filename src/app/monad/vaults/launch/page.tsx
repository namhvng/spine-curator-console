"use client";
import { useQuery } from "@tanstack/react-query";
import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { formatEther, isAddressEqual, zeroAddress } from "viem";
import { useAccount } from "wagmi";
import { indexer, useClient, useNow, useVault, useVaults, VaultTabs } from "@/monad/app";
import { A, ASSETS, DEBT_FEED_HEARTBEAT, feedStale, LOCKS, readFeeds, span, type Vault } from "@/monad/core";

const Z = BigInt(0);
type Check = [state: "ok" | "todo" | "warn", text: string];
type StepT = { title: string; checks: Check[]; href?: string; go?: string };
const yes = (b: boolean, done: string, todo: string): Check => (b ? ["ok", done] : ["todo", todo]);

function build(v: Vault | undefined, now: number, pre: Check[], tried: { borrowed: boolean } | undefined): StepT[] {
  const m = (t: string) => (v ? `/monad/vaults/${v.address}#${t}` : undefined);
  const steps: StepT[] = [{ title: "Prepare", checks: pre }, { title: "Create the vault", href: v ? m("overview") : "/monad/vaults/create", go: v ? "View" : "Create", checks: v ? [["ok", `${v.name} is on Monad`], v.ownerIsContract ? ["ok", "Owned by a contract, such as a Safe"] : ["warn", "Owned by a single-key wallet. Move it to a Safe before outside money arrives"], isAddressEqual(v.owner, v.controllerOwner) ? ["ok", "Same owner on both contracts"] : ["warn", "The two contracts have different owners"], v.maxDelay >= 604800 ? ["ok", `Delays can go up to ${span(v.maxDelay)}`] : ["warn", `Delays can never be longer than ${span(v.maxDelay)}`]] : [["todo", "Use your Safe as the owner"]] }];
  const c = v?.collaterals ?? [], mk = v?.markets.filter((x) => x.maturity > now && x.offers.some((o) => o.limit > Z)) ?? [], subs = v?.subVaults.filter((s) => s.active) ?? [];
  const offers = mk.flatMap((x) => x.offers.filter((o) => o.limit > Z)), total = subs.reduce((s, x) => s + x.weight, 0), locks = LOCKS.filter((l) => l.suggested > 0), set = locks.filter((l) => (v?.delays[`${l.which}:${l.fn}`] ?? 0) > 0);
  steps.push(
    { title: "Set fees and the deposit cap", href: m("fees"), checks: [yes(Boolean(v && v.perfFee.bps + v.mgtFee.bps > 0), `Fees: ${(v?.perfFee.bps ?? 0) / 100}% performance, ${(v?.mgtFee.bps ?? 0) / 100}% management`, "Set the performance or management fee"), yes(Boolean(v && v.earlyExitTo !== zeroAddress), "Early exit fees have a receiver", "Choose who receives early exit fees"), yes(Boolean(v && v.maxDeposit > Z), "The vault accepts deposits", "Set a small deposit cap to start"), yes(Boolean(v?.softLiqDelay), "Soft liquidation delay is set", "Set the soft liquidation delay")] },
    { title: "Approve collateral", href: m("credit"), checks: [yes(c.length > 0, `Approved: ${c.map((x) => x.token.symbol).join(", ")}`, "Add the first collateral"), ...c.flatMap((x): Check[] => [x.ltv < x.softLltv && x.softLltv < x.lltv ? ["ok", `${x.token.symbol}: ${x.ltv / 100}% max, ${x.softLltv / 100}% soft, ${x.lltv / 100}% liquidation`] : ["warn", `${x.token.symbol}: leave a gap between the max, soft and liquidation LTV`], feedStale(x.feed, now) ? ["warn", `${x.token.symbol}: the price is older than its ${span(x.feed.heartbeat)} heartbeat`] : ["ok", `${x.token.symbol}: price is fresh`]])] },
    { title: "Open a market and post rates", href: m("credit"), checks: [yes(mk.length > 0, `${mk.length} open market${mk.length === 1 ? "" : "s"}, ${offers.length} offer${offers.length === 1 ? "" : "s"}`, "Create a market with at least one offer"), ...(offers.some((o) => !o.grace) ? [["warn", "Some offers have no grace period after maturity"] as Check] : []), ...(offers.some((o) => o.min <= Z) ? [["warn", "Some offers have no smallest loan"] as Check] : [])] },
    { title: "Route idle money", href: m("routing"), checks: [yes(total === 100, `${subs.length} destination${subs.length === 1 ? "" : "s"}, weights total 100`, subs.length ? `Weights total ${total}. They should total 100` : "Add at least one destination"), ...(subs.length === 1 ? [["warn", "Everything idle goes to one vault. A second one spreads the risk"] as Check] : [])] },
    { title: "Test with small amounts", href: v ? `/monad/lend/${v.address}` : undefined, go: "Deposit", checks: [yes(Boolean(v && v.totalSupply > Z), "First deposit is in", "Make a small deposit and leave part of it in"), yes(Boolean(v && (v.totalDebt > Z || tried?.borrowed)), "A test loan has been made", "Borrow the smallest amount, then repay it")] },
    { title: "Turn on the timelocks", href: m("timelocks"), checks: [set.length === locks.length ? ["ok", "Every suggested setting has a delay"] : ["todo", `${set.length} of ${locks.length} suggested settings have a delay`]] },
    { title: "Open to lenders", href: v ? `/monad/lend/${v.address}` : undefined, checks: [yes(Boolean(v?.listed), "Listed by Spine", "Ask Spine to list the vault with your name and logo"), ...(v?.listed && v.curator?.name === "Spine" ? [["warn", "The curator shows as Spine"] as Check] : []), yes(Boolean(v && !v.paused && !v.controllerPaused), "Both contracts are running", "Both contracts must be running"), ["todo", "Raise the deposit cap in stages"]] },
  );
  return steps;
}

function Launch() {
  const router = useRouter();
  const pick = useSearchParams().get("vault") ?? "";
  const { address } = useAccount();
  const client = useClient();
  const now = useNow();
  const list = useVaults(true);
  const q = useVault(pick);
  const v = q.data;
  const pre = useQuery({ queryKey: ["prep", address], refetchInterval: 60_000, queryFn: async () => ({ mon: address ? await client.getBalance({ address }) : Z, code: await client.getCode({ address: A.factory }), feeds: await readFeeds(client, ASSETS.map((a) => ({ address: a.feed, heartbeat: DEBT_FEED_HEARTBEAT }))) }) });
  const tried = useQuery({ queryKey: ["tried", v?.controller], enabled: Boolean(v), queryFn: async () => ({ borrowed: (await indexer<{ borroweds: unknown[] }>("borrows", v!.controller)).borroweds.length > 0 }) });
  const feed = (i: number, s: string): Check => { const f = pre.data?.feeds[i]; return !f ? ["todo", `Checking the ${s} price`] : feedStale(f, now) ? ["warn", `${s} price is out of date`] : ["ok", `${s} price is fresh: $${f.price?.toLocaleString("en-US", { maximumFractionDigits: 4 })}`]; };
  const first: Check[] = [
    yes(Boolean(address), "Wallet connected", "Connect a wallet"), yes(Boolean(pre.data && pre.data.mon > Z), `${Number(formatEther(pre.data?.mon ?? Z)).toFixed(2)} MON for gas`, "Add MON for gas"),
    pre.error ? ["warn", "Could not reach Monad"] : yes(Boolean(pre.data?.code && pre.data.code !== "0x"), "Spine's vault factory is live", "Checking Spine's vault factory"), ...ASSETS.map((a, i) => feed(i, a.label)),
  ];
  const steps = build(v, now, first, tried.data);
  const done = steps.map((s) => s.checks.every(([k]) => k !== "todo"));
  const next = done.indexOf(false);
  return (
    <section className="page wrap">
      <div className="ph"><h1>Launch a vault</h1></div>
      <VaultTabs />
      <div className="card">
        <div className="mhead"><label className="field grow"><span>Vault</span><select className="input" value={pick.toLowerCase()} onChange={(e) => router.replace(e.target.value ? `/monad/vaults/launch?vault=${e.target.value}` : "/monad/vaults/launch")}><option value="">A new vault</option>{(list.data?.vaults ?? []).map((x) => <option key={x.address} value={x.address.toLowerCase()}>{x.name} ({x.address.slice(0, 6)}…{x.address.slice(-4)})</option>)}{pick && !list.data?.vaults.some((x) => x.address.toLowerCase() === pick.toLowerCase()) && <option value={pick.toLowerCase()}>{v?.name ?? pick}</option>}</select></label><span className="mute small">{done.filter(Boolean).length} of 9 done</span></div>
        {q.error && <p className="note note-warn" style={{ margin: 16 }}>This vault could not be read.</p>}
        {steps.map((s, i) => {
          // A finished step shrinks to its title, plus anything that still needs attention.
          const checks = done[i] ? s.checks.filter(([k]) => k !== "ok") : s.checks;
          return (
          <div key={s.title} className={`mstep ${done[i] ? "done" : i === next ? "next" : ""}`}>
            <span className="n">{done[i] ? "✓" : i + 1}</span>
            <div><h3>{s.title}</h3>{checks.length > 0 && <ul>{checks.map(([k, t]) => <li key={t} className={k}><i>{k === "ok" ? "✓" : k === "warn" ? "!" : "○"}</i><span>{t}</span></li>)}</ul>}</div>
            {s.href ? <a className={`btn ${i === next ? "btn-primary" : done[i] ? "btn-ghost" : ""}`} href={s.href}>{s.go ?? (done[i] ? "Review" : "Open")}</a> : <span />}
          </div>
        );})}
      </div>
    </section>
  );
}
export default function Page() {
  return <Suspense><Launch /></Suspense>;
}
