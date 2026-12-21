"use client";
import { useState } from "react";
import { useAccount, useSignMessage } from "wagmi";
import { useApi } from "@/lib/api";
import { useWalletGate } from "./bits";

const linkMessage = (address: string, issued: string) => `Spine liquidation alerts\nWallet: ${address.toLowerCase()}\nIssued: ${issued}`;

/** Telegram liquidation alerts: the wallet signs a message, the bot link ties the chat to that wallet. */
export function AlertsCard() {
  const { address } = useAccount();
  const gate = useWalletGate();
  const status = useApi<{ available: boolean; subscribed: number }>(`/api/alerts/status${address ? `?address=${address}` : ""}`, 20_000);
  const { signMessageAsync } = useSignMessage();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [link, setLink] = useState("");
  if (!status.data?.available) return null;
  const on = status.data.subscribed > 0;

  const go = async () => {
    if (!gate.ready) return gate.act();
    setErr("");
    setBusy(true);
    try {
      const issued = new Date().toISOString();
      const signature = await signMessageAsync({ message: linkMessage(address!, issued) });
      const r = await fetch("/api/alerts/link", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address, issued, signature }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "Could not create the link");
      setLink(j.url);
      window.open(j.url, "_blank", "noopener");
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setErr(/rejected|denied/i.test(m) ? "Signature cancelled" : m);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card posc">
      <div className="ph2">
        <h2>Liquidation alerts</h2>
        {on ? <span className="tag g">On</span> : <span className="badge">Off</span>}
      </div>
      <div style={{ padding: "12px 16px 16px", fontSize: 14 }}>
        <p className="mute" style={{ margin: "0 0 12px" }}>
          {on
            ? "Telegram will message you when a position's health factor drops near 1. Send /threshold 1.2 to the bot to change the level, or /stop to turn it off."
            : "Get a Telegram message when any of your positions gets close to liquidation. You sign a message to prove the wallet is yours; no transaction, no gas."}
        </p>
        <button className="go sec" style={{ marginTop: 0 }} disabled={busy} onClick={go}>
          {!gate.ready ? gate.label : busy ? "Sign in your wallet…" : on ? "Link another Telegram chat" : "Get Telegram alerts"}
        </button>
        {link && (
          <p className="mute" style={{ fontSize: 12, margin: "8px 0 0" }}>
            Didn&apos;t open? <a className="vio" href={link} target="_blank" rel="noreferrer">Open the bot</a> and press Start.
          </p>
        )}
        {err && <div className="err">{err}</div>}
      </div>
    </div>
  );
}
