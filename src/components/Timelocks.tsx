"use client";
import { useEffect, useState } from "react";
import type { Address, Hex } from "viem";
import type { Pending, VaultSnapshot } from "@/lib/reader";
import {
  adapterExecute, adapterRevoke, adapterSubmit, encAdapter, encVault, vaultExecute, vaultRevoke, vaultSubmit,
} from "@/lib/actions";
import { describePending, FN_INFO, fnTitle } from "@/lib/describe";
import { explorerTx, fmtDuration } from "@/lib/format";
import { ago } from "@/lib/api";
import { Addr, Badge, Button, Card, Flash, Input, Note, useQueue } from "./ui";

const nowSec = () => BigInt(Math.floor(Date.now() / 1000));

/** Re-renders every few seconds so countdowns move. */
function useTick(ms = 5000) {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((x) => x + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

function accept(p: Pending) {
  return p.scope === "vault" ? vaultExecute(p.target, fnTitle(p.name), p.data) : adapterExecute(p.target, fnTitle(p.name), p.data);
}
function decline(p: Pending) {
  return p.scope === "vault" ? vaultRevoke(p.target, fnTitle(p.name), p.data) : adapterRevoke(p.target, fnTitle(p.name), p.data);
}

export function pendingCounts(snap?: VaultSnapshot) {
  if (!snap) return { ready: 0, waiting: 0 };
  const n = nowSec();
  const ready = snap.pending.filter((p) => p.executableAt <= n).length;
  return { ready, waiting: snap.pending.length - ready };
}

export function TimelocksPanel({ snap }: { snap: VaultSnapshot }) {
  useTick();
  const [allHistory, setAllHistory] = useState(false);
  const { queue, flash } = useQueue();
  const now = nowSec();
  const ready = snap.pending.filter((p) => p.executableAt <= now);
  const waiting = snap.pending.filter((p) => p.executableAt > now).sort((a, b) => (a.executableAt < b.executableAt ? -1 : 1));
  const blue = snap.adapters.find((a) => a.isBlue);
  const locked = snap.timelocks.filter((t) => t.timelock > BigInt(0) && t.name !== "decreaseTimelock").length;
  const abdicated = snap.timelocks.filter((t) => t.abdicated).length + (blue?.timelocks.filter((t) => t.abdicated).length ?? 0);

  return (
    <div className="vstack">
      <Card title="Timelocks" right={<Flash text={flash} />}>
        <div className="stats">
          <div><small>Ready to accept</small><b>{ready.length}</b></div>
          <div><small>Waiting for timelock</small><b>{waiting.length}</b></div>
          <div><small>Functions with a timelock</small><b>{locked} of {snap.timelocks.length - 1}</b></div>
          <div><small>Abdicated</small><b>{abdicated}</b></div>
        </div>
        <p className="muted small">
          Risk-increasing changes go through a timelock. The curator <b>submits</b> a change, it waits out the timelock, then anyone can <b>accept</b> it (send the change itself). Until it is accepted, the curator or a sentinel can <b>decline</b> it (revoke). Changes that only reduce risk, such as lowering caps, deallocating or setting the max rate, apply immediately and never appear here.
        </p>
      </Card>

      <Card
        title={<>Needs approval {ready.length > 0 && <Badge tone="ok">{ready.length} ready</Badge>}</>}
        right={ready.length > 1 ? <Button kind="primary" onClick={() => queue(...ready.map(accept))}>Accept all {ready.length}</Button> : undefined}
      >
        {ready.length === 0 ? <p className="muted">Nothing is waiting for approval.</p> : <PendingTable snap={snap} rows={ready} onQueue={queue} />}
      </Card>

      <Card title={<>Waiting for timelock {waiting.length > 0 && <Badge tone="warn">{waiting.length}</Badge>}</>}>
        {waiting.length === 0 ? <p className="muted">No submitted changes are counting down.</p> : <PendingTable snap={snap} rows={waiting} onQueue={queue} />}
        {snap.logsError && <Note tone="warn">Couldn&apos;t read the vault&apos;s history ({snap.logsError}), so submitted changes may be missing. Set the deployment block in Settings and refresh.</Note>}
      </Card>

      <TimelockTable snap={snap} scope="vault" target={snap.vault} rows={snap.timelocks} />
      {blue && <TimelockTable snap={snap} scope="adapter" target={blue.address} rows={blue.timelocks} />}

      <Card title="History" right={snap.timelockHistory.length > 12 ? <Button kind="ghost" onClick={() => setAllHistory((x) => !x)}>{allHistory ? "Show fewer" : `Show all ${snap.timelockHistory.length}`}</Button> : undefined}>
        {snap.timelockHistory.length === 0 ? <p className="muted">No timelocked changes yet.</p> : (
          <table className="table compact">
            <thead><tr><th>When</th><th>Event</th><th>Change</th><th>Tx</th></tr></thead>
            <tbody>
              {(allHistory ? snap.timelockHistory : snap.timelockHistory.slice(0, 12)).map((h) => {
                const d = describePending(snap, h.data, h.scope, true);
                return (
                  <tr key={h.txHash + h.kind + h.data}>
                    <td className="muted nowrap">{ago(h.ts)}</td>
                    <td><Badge tone={h.kind === "Accepted" ? "ok" : h.kind === "Declined" ? "danger" : "muted"}>{h.kind}</Badge></td>
                    <td><b>{d.title}</b>{h.scope === "adapter" && <span className="muted"> (adapter)</span>} <span className="muted">{d.detail}</span></td>
                    <td><a className="addr" href={explorerTx(h.txHash)} target="_blank" rel="noreferrer">{h.txHash.slice(0, 10)}…</a></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

function PendingTable({ snap, rows, onQueue }: { snap: VaultSnapshot; rows: Pending[]; onQueue: (...a: ReturnType<typeof accept>[]) => void }) {
  const now = nowSec();
  return (
    <table className="table">
      <thead><tr><th>Change</th><th>Submitted</th><th>Timelock</th><th></th></tr></thead>
      <tbody>
        {rows.map((p) => {
          const d = describePending(snap, p.data, p.scope);
          const left = p.executableAt > now ? p.executableAt - now : BigInt(0);
          const total = p.submittedAt ? Number(p.executableAt) - p.submittedAt : 0;
          const done = total > 0 ? Math.min(1, 1 - Number(left) / total) : 1;
          return (
            <tr key={p.target + p.data}>
              <td>
                <b>{d.title}</b>{p.scope === "adapter" && <span className="muted"> (adapter)</span>}
                <div className="muted small">{d.detail}</div>
              </td>
              <td className="muted small">{p.submittedAt ? ago(p.submittedAt) : "—"}{p.txHash && <> · <a className="addr" href={explorerTx(p.txHash)} target="_blank" rel="noreferrer">tx</a></>}</td>
              <td style={{ minWidth: 150 }}>
                {left === BigInt(0) ? <Badge tone="ok">Ready</Badge> : <span className="small">{fmtDuration(left)} left</span>}
                <div className="tl-bar"><i style={{ width: `${done * 100}%` }} /></div>
                <div className="muted small">{new Date(Number(p.executableAt) * 1000).toLocaleString()}</div>
              </td>
              <td className="actions">
                <Button kind="primary" disabled={left > BigInt(0)} title={left > BigInt(0) ? "Can be accepted once the timelock has passed" : "Anyone can accept"} onClick={() => onQueue(accept(p))}>Accept</Button>
                <Button kind="danger" title="Curator or sentinel" onClick={() => onQueue(decline(p))}>Decline</Button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function TimelockTable({ snap, scope, target, rows }: { snap: VaultSnapshot; scope: "vault" | "adapter"; target: Address; rows: { name: string; selector: Hex; timelock: bigint; abdicated: boolean }[] }) {
  const { queue, flash } = useQueue();
  const [editing, setEditing] = useState<Hex | undefined>();
  const [days, setDays] = useState("0");
  const [hours, setHours] = useState("0");
  const now = nowSec();
  const enc = scope === "vault" ? encVault : encAdapter;
  const incTl = rows.find((r) => r.name === "increaseTimelock")?.timelock ?? BigInt(0);
  const pendingFor = (sel: Hex) =>
    snap.pending.find((p) => p.scope === scope && p.target.toLowerCase() === target.toLowerCase() && (p.name === "increaseTimelock" || p.name === "decreaseTimelock") && p.data.slice(10, 18).toLowerCase() === sel.slice(2).toLowerCase());

  const queueChange = (r: (typeof rows)[number]) => {
    const secs = BigInt(Math.round(Number(days || 0) * 86400 + Number(hours || 0) * 3600));
    if (secs === r.timelock) return;
    const up = secs > r.timelock;
    const fn = up ? "increaseTimelock" : "decreaseTimelock";
    const inner = enc(fn, [r.selector, secs]);
    const label = `${fnTitle(r.name)} timelock ${fmtDuration(r.timelock)} → ${fmtDuration(secs)}`;
    // Raising waits for increaseTimelock's own timelock; lowering waits for the function's current timelock.
    const wait = up ? incTl : r.timelock;
    const sub = scope === "vault" ? vaultSubmit(target, label, inner) : adapterSubmit(target, label, inner);
    const exe = scope === "vault" ? vaultExecute(target, label, inner) : adapterExecute(target, label, inner);
    queue(...(wait === BigInt(0) ? [sub, exe] : [sub]));
    setEditing(undefined);
  };

  return (
    <Card title={scope === "vault" ? "Vault timelocks" : <>Adapter timelocks <Addr a={target} /></>} right={<Flash text={flash} />}>
      <table className="table">
        <thead><tr><th>Function</th><th>Timelock</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {rows.filter((r) => r.name !== "decreaseTimelock").map((r) => {
            const pend = pendingFor(r.selector);
            const pd = pend && describePending(snap, pend.data, scope);
            return (
              <tr key={r.selector}>
                <td>
                  <b>{fnTitle(r.name)}</b> <code className="muted small">{r.name}</code>
                  <div className="muted small">{FN_INFO[r.name]?.what}</div>
                  {editing === r.selector && (
                    <div className="row" style={{ marginTop: 8 }}>
                      <label className="field"><span className="field-label">Days</span><Input value={days} onChange={(e) => setDays(e.target.value)} /></label>
                      <label className="field"><span className="field-label">Hours</span><Input value={hours} onChange={(e) => setHours(e.target.value)} /></label>
                      <Button kind="primary" onClick={() => queueChange(r)}>Queue</Button>
                      <Button kind="ghost" onClick={() => setEditing(undefined)}>Cancel</Button>
                    </div>
                  )}
                  {editing === r.selector && (
                    <p className="muted small">
                      Raising waits {fmtDuration(incTl)} (the timelock on lengthening timelocks). Lowering waits the current {fmtDuration(r.timelock)}.
                      {(incTl === BigInt(0) || r.timelock === BigInt(0)) && " With no wait, submit and accept are queued together."}
                    </p>
                  )}
                </td>
                <td>{r.abdicated ? "—" : fmtDuration(r.timelock)}</td>
                <td>
                  {r.abdicated ? <Badge tone="danger">Abdicated</Badge> : r.timelock === BigInt(0) ? <Badge tone="warn">No delay</Badge> : <Badge tone="ok">Timelocked</Badge>}
                  {pend && pd && <div className="small" style={{ marginTop: 4 }}>Pending → {pd.detail.split("→ ")[1]}{pend.executableAt > now ? `, ${fmtDuration(pend.executableAt - now)} left` : ", ready"}</div>}
                </td>
                <td className="actions">
                  {!r.abdicated && editing !== r.selector && (
                    <Button onClick={() => { setEditing(r.selector); setDays(String(Math.floor(Number(r.timelock) / 86400))); setHours(String(Math.floor((Number(r.timelock) % 86400) / 3600))); }}>Change</Button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted small">
        Shortening a timelock always waits for that function&apos;s current timelock, so a timelock can&apos;t be removed faster than it protects.
        {scope === "vault" && " Abdicating (in the Curator tab) disables a function forever."}
      </p>
      {scope === "vault" && rows.every((r) => r.timelock === BigInt(0)) && (
        <Note tone="warn">Every timelock is zero, so the curator can change caps, fees and allocators instantly. That&apos;s fine while testing; raise them before taking real deposits.</Note>
      )}
    </Card>
  );
}
