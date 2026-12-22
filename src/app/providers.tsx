"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { WagmiProvider, createConfig, http, useConnect, useDisconnect } from "wagmi";
import { injected } from "wagmi/connectors";
import { PrivyProvider, usePrivy } from "@privy-io/react-auth";
import { WagmiProvider as PrivyWagmiProvider, createConfig as createPrivyConfig } from "@privy-io/wagmi";
import { chain, DEFAULT_RPC } from "@/lib/config";
import { WalletActionsContext } from "@/lib/wallet";

// Privy is used when NEXT_PUBLIC_PRIVY_APP_ID is set (the same login Spine uses);
// otherwise the site falls back to the browser wallet (injected connector).
const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
const transports = { [chain.id]: http(DEFAULT_RPC, { batch: true }) };

const injectedConfig = createConfig({
  chains: [chain],
  connectors: [injected({ shimDisconnect: true })],
  transports,
  ssr: true,
});
const privyWagmiConfig = createPrivyConfig({ chains: [chain], transports, ssr: true });

function InjectedActions({ children }: { children: ReactNode }) {
  const { connect, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  return (
    <WalletActionsContext.Provider
      value={{
        connect: () => connectors[0] && connect({ connector: connectors[0], chainId: chain.id }),
        disconnect: () => disconnect(),
        connecting: isPending,
        provider: "injected",
      }}
    >
      {children}
    </WalletActionsContext.Provider>
  );
}

function PrivyActions({ children }: { children: ReactNode }) {
  const { ready, authenticated, login, logout, connectWallet } = usePrivy();
  return (
    <WalletActionsContext.Provider
      value={{
        // already signed in (e.g. email) but no wallet linked to wagmi yet: open the wallet picker instead
        connect: () => (authenticated ? connectWallet() : login()),
        disconnect: () => logout(),
        connecting: !ready,
        provider: "privy",
      }}
    >
      {children}
    </WalletActionsContext.Provider>
  );
}

export function Providers({ children }: { children: ReactNode }) {
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } } }));

  // Spine Monad brings its own Privy setup, for its own chain (src/monad/app.tsx).
  const monad = usePathname().startsWith("/monad");

  if (!PRIVY_APP_ID || monad)
    return (
      <WagmiProvider config={injectedConfig} reconnectOnMount={!monad}>
        <QueryClientProvider client={qc}>
          <InjectedActions>{children}</InjectedActions>
        </QueryClientProvider>
      </WagmiProvider>
    );

  return (
    <PrivyProvider
      appId={PRIVY_APP_ID}
      clientId={process.env.NEXT_PUBLIC_PRIVY_CLIENT_ID || undefined}
      config={{
        appearance: { theme: "light", accentColor: "#6e56cf", walletChainType: "ethereum-only", landingHeader: "Connect to Spine" },
        loginMethods: ["wallet", "email", "google"],
        embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" } },
        defaultChain: chain,
        supportedChains: [chain],
      }}
    >
      <QueryClientProvider client={qc}>
        <PrivyWagmiProvider config={privyWagmiConfig}>
          <PrivyActions>{children}</PrivyActions>
        </PrivyWagmiProvider>
      </QueryClientProvider>
    </PrivyProvider>
  );
}
