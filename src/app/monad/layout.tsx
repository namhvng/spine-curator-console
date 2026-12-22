import type { Metadata } from "next";
import { MonadApp } from "@/monad/app";
import "./monad.css";

export const metadata: Metadata = {
  title: "Spine Monad",
  description: "Fixed-rate credit vaults on Monad: lend, borrow and curate.",
};

export default function MonadLayout({ children }: { children: React.ReactNode }) {
  return <MonadApp>{children}</MonadApp>;
}
