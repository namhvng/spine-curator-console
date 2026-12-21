import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  webpack: (config) => {
    // Optional dependencies of wallet SDKs bundled by wagmi's connectors; not used in the browser build.
    config.externals = [...(config.externals || []), "pino-pretty", "lokijs", "encoding"];
    // Privy's Solana / Farcaster extras are optional peers; this site is Ethereum-only.
    config.resolve.fallback = {
      ...(config.resolve.fallback || {}),
      "@react-native-async-storage/async-storage": false,
      "@farcaster/mini-app-solana": false,
      "@solana/kit": false,
      "@solana-program/memo": false,
      "@solana-program/token": false,
      "@solana-program/system": false,
    };
    return config;
  },
};

export default nextConfig;
