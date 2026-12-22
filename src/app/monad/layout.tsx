import type { Metadata } from "next";
import { MonadApp } from "@/monad/app";
import "./monad.css";

export const metadata: Metadata = {
  title: "Spine Monad",
  description: "Fixed-rate credit vaults on Monad: lend, borrow and curate.",
};

export default function MonadLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {/* Start these while the scripts are still loading. */}
      <link rel="preload" href="/monad/api/spine?kind=lists" as="fetch" crossOrigin="anonymous" />
      <link rel="preconnect" href="https://rpc.monad.xyz" crossOrigin="anonymous" />
      <MonadApp>{children}</MonadApp>
    </>
  );
}
