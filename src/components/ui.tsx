"use client";
import { useState, type ReactNode } from "react";
import type { Address, Hex } from "viem";
import { isAddress } from "viem";
import { explorerAddr, fmtDuration, short } from "@/lib/format";
import { useStore } from "@/lib/store";
import type { Action } from "@/lib/actions";
import { vaultExecute, vaultSubmit, adapterSubmit, adapterExecute, type VaultTimelocked } from "@/lib/actions";
import type { VaultSnapshot } from "@/lib/reader";

export function Card({ title, children, right, tone }: { title?: ReactNode; children: ReactNode; right?: ReactNode; tone?: "danger" }) {
  return (
    <section className={`card ${tone === "danger" ? "card-danger" : ""}`}>
      {(title || right) && (
        <header className="card-head">
          <h3>{title}</h3>
          <div>{right}</div>
        </header>
      )}
      {children}
    </section>
  );
}

export function Row({ children }: { children: ReactNode }) {
  return <div className="row">{children}</div>;
}

export function Field({ label, hint, children, grow }: { label: string; hint?: ReactNode; children: ReactNode; grow?: boolean }) {
  return (
    <label className={`field ${grow ? "grow" : ""}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  const { invalid, className, ...rest } = props;
  return <input {...rest} className={`input ${invalid ? "invalid" : ""} ${className ?? ""}`} />;
}

export function AddressInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const bad = value.length > 0 && !isAddress(value.trim());
  return <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? "0x…"} invalid={bad} spellCheck={false} />;
}

export function Select({ value, onChange, children }: { value: string; onChange: (v: string) => void; children: ReactNode }) {
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      {children}
    </select>
  );
}

export function Button({ children, onClick, disabled, kind, title }: { children: ReactNode; onClick?: () => void; disabled?: boolean; kind?: "primary" | "danger" | "ghost"; title?: string }) {
  return (
    <button type="button" className={`btn ${kind ? `btn-${kind}` : ""}`} onClick={onClick} disabled={disabled} title={title}>
      {children}
    </button>
  );
}

export function Badge({ children, tone }: { children: ReactNode; tone?: "ok" | "warn" | "danger" | "muted" }) {
  const cls = tone === "ok" ? "tag g" : tone === "warn" ? "tag a" : tone === "danger" ? "tag r" : "badge";
  return <span className={cls}>{children}</span>;
}

export function Addr({ a, label }: { a?: string; label?: string }) {
  if (!a) return <span className="muted">—</span>;
  return (
    <a className="addr" href={explorerAddr(a)} target="_blank" rel="noreferrer" title={a}>
      {label ?? short(a)}
    </a>
  );
}

export function Note({ children, tone }: { children: ReactNode; tone?: "warn" | "danger" | "info" }) {
  return <div className={`note note-${tone ?? "info"}`}>{children}</div>;
}

export function KV({ k, v }: { k: ReactNode; v: ReactNode }) {
  return (
    <div className="kv">
      <span className="kv-k">{k}</span>
      <span className="kv-v">{v}</span>
    </div>
  );
}

/** Adds actions to the queue and flashes a confirmation. */
export function useQueue() {
  const add = useStore((s) => s.add);
  const [flash, setFlash] = useState("");
  return {
    flash,
    queue: (...a: (Action | undefined)[]) => {
      const list = a.filter(Boolean) as Action[];
      if (!list.length) return;
      add(...list);
      setFlash(`Added ${list.length} to queue`);
      setTimeout(() => setFlash(""), 1800);
    },
  };
}

export function Flash({ text }: { text: string }) {
  return text ? <span className="flash">{text}</span> : null;
}

/** Buttons for a vault function behind the curator timelock. */
export function TimelockedButtons({ snap, name, label, inner, disabled }: { snap: VaultSnapshot; name: VaultTimelocked; label: string; inner?: Hex; disabled?: boolean }) {
  const { queue, flash } = useQueue();
  const t = snap.timelocks.find((x) => x.name === name);
  const tl = name === "decreaseTimelock" && inner ? snap.timelocks.find((x) => x.selector === (`0x${inner.slice(10, 18)}` as Hex))?.timelock ?? t?.timelock : t?.timelock;
  const abdicated = t?.abdicated;
  const off = disabled || !inner || abdicated;
  const pending = inner ? snap.pending.find((p) => p.scope === "vault" && p.data.toLowerCase() === inner.toLowerCase()) : undefined;
  const now = BigInt(Math.floor(Date.now() / 1000));
  return (
    <div className="tl-buttons">
      {abdicated ? (
        <Badge tone="danger">Abdicated: can never be called</Badge>
      ) : (
        <span className="muted small">Timelock: {fmtDuration(tl ?? BigInt(0))}</span>
      )}
      {pending ? (
        <Button kind="primary" disabled={pending.executableAt > now} onClick={() => queue(vaultExecute(snap.vault, label, inner!))}>
          {pending.executableAt > now ? `Pending, executable in ${fmtDuration(pending.executableAt - now)}` : "Queue execute"}
        </Button>
      ) : (
        <>
          <Button disabled={off} onClick={() => queue(vaultSubmit(snap.vault, label, inner!))}>
            Queue submit
          </Button>
          {(tl ?? BigInt(0)) === BigInt(0) && (
            <Button kind="primary" disabled={off} onClick={() => queue(vaultSubmit(snap.vault, label, inner!), vaultExecute(snap.vault, label, inner!))}>
              Queue submit + execute
            </Button>
          )}
        </>
      )}
      <Flash text={flash} />
    </div>
  );
}

export function AdapterTimelockedButtons({ snap, adapter, name, label, inner }: { snap: VaultSnapshot; adapter: Address; name: string; label: string; inner?: Hex }) {
  const { queue, flash } = useQueue();
  const ad = snap.adapters.find((a) => a.address.toLowerCase() === adapter.toLowerCase());
  const t = ad?.timelocks.find((x) => x.name === name);
  const pending = inner ? snap.pending.find((p) => p.scope === "adapter" && p.data.toLowerCase() === inner.toLowerCase()) : undefined;
  const now = BigInt(Math.floor(Date.now() / 1000));
  if (t?.abdicated) return <Badge tone="danger">Abdicated</Badge>;
  return (
    <div className="tl-buttons">
      <span className="muted small">Adapter timelock: {fmtDuration(t?.timelock ?? BigInt(0))}</span>
      {pending ? (
        <Button kind="primary" disabled={pending.executableAt > now} onClick={() => queue(adapterExecute(adapter, label, inner!))}>
          {pending.executableAt > now ? `Pending, ${fmtDuration(pending.executableAt - now)} left` : "Queue execute"}
        </Button>
      ) : (
        <>
          <Button disabled={!inner} onClick={() => queue(adapterSubmit(adapter, label, inner!))}>
            Queue submit
          </Button>
          {(t?.timelock ?? BigInt(0)) === BigInt(0) && (
            <Button kind="primary" disabled={!inner} onClick={() => queue(adapterSubmit(adapter, label, inner!), adapterExecute(adapter, label, inner!))}>
              Queue submit + execute
            </Button>
          )}
        </>
      )}
      <Flash text={flash} />
    </div>
  );
}
