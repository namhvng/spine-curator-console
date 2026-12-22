"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useAccount, useSwitchChain } from "wagmi";
import { useWalletActions } from "@/lib/wallet";
import { chain, EXPLORER } from "@/lib/config";
import { NetGlyph, shortAddr } from "./kit";

/** Spine's mark, from spine.finance (lightFav.svg). */
export function SpineMark() {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/spine-mark.svg" width={26} height={26} alt="" aria-hidden="true" />;
}

export function Header() {
  const path = usePathname();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const { address, isConnected, chainId } = useAccount();
  const { connect, disconnect, connecting: isPending } = useWalletActions();
  const { switchChain } = useSwitchChain();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("click", h);
    return () => document.removeEventListener("click", h);
  }, []);

  const nav: [string, string][] = [["/", "Earn"], ["/borrow", "Borrow"], ["/curator", "Curator"]];
  const on = (href: string) => (href === "/" ? path === "/" || path.startsWith("/vault") : path.startsWith(href) || (href === "/borrow" && path.startsWith("/market")));
  const wrong = mounted && isConnected && chainId !== chain.id;
  if (path.startsWith("/monad")) return null; // Spine Monad has its own header

  return (
    <header className="hd wrap">
      <Link className="logo" href="/">
        <SpineMark />
        Spine
      </Link>
      <nav className="pills" aria-label="Pages">
        {nav.map(([href, l]) => (
          <Link key={href} href={href} className={on(href) ? "on" : ""}>
            {l}
          </Link>
        ))}
      </nav>
      <a className="net" href={EXPLORER} target="_blank" rel="noreferrer" title="Network: RISE. Opens the RISE explorer">
        <NetGlyph /> RISE
      </a>
      <ThemeButton />
      <div className="acct" ref={ref}>
        {!mounted ? (
          <button className="acctBtn">Connect wallet</button>
        ) : !isConnected ? (
          <button className="acctBtn" disabled={isPending} onClick={() => connect()}>
            <WalletGlyph />
            {isPending ? "Connecting…" : "Connect wallet"}
          </button>
        ) : wrong ? (
          <button className="acctBtn" onClick={() => switchChain({ chainId: chain.id })}>Switch to RISE</button>
        ) : (
          <button className="acctBtn" aria-haspopup="true" onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}>
            <WalletGlyph />
            {shortAddr(address)}
          </button>
        )}
        {open && (
          <div className="pop">
            <button className="a" onClick={() => navigator.clipboard.writeText(address ?? "")}>
              <span>Copy address</span>
              <span className="mute">{shortAddr(address)}</span>
            </button>
            <button className="a" onClick={() => { disconnect(); setOpen(false); }}>
              <span>Disconnect</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
}

/** SpineSim's theme switch: light by default, remembered per browser. */
function ThemeButton() {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.style.colorScheme === "dark"), []);
  const flip = () => {
    const next = dark ? "light" : "dark";
    document.documentElement.style.colorScheme = next;
    try {
      localStorage.setItem("spine-theme", next);
    } catch {
      /* storage off */
    }
    setDark(!dark);
  };
  return (
    <button className="thm" onClick={flip} aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}>
      {dark ? "☀ Light" : "☾ Dark"}
    </button>
  );
}

function WalletGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="1.5" y="3.5" width="13" height="10" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M10 8.5h2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M3 3.5 10 1.5v2" fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}
