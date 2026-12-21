"use client";
import { createContext, useContext } from "react";

/** Connect / disconnect, whichever wallet provider the site runs with (Privy or the browser wallet). */
export type WalletActions = { connect: () => void; disconnect: () => void; connecting: boolean; provider: "privy" | "injected" };

export const WalletActionsContext = createContext<WalletActions>({ connect: () => {}, disconnect: () => {}, connecting: false, provider: "injected" });

export const useWalletActions = () => useContext(WalletActionsContext);
