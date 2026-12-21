import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  webpack: (config) => {
    // Optional dependencies of wallet SDKs bundled by wagmi's connectors; not used in the browser build.
    config.externals = [...(config.externals || []), "pino-pretty", "lokijs", "encoding"];
    config.resolve.fallback = { ...(config.resolve.fallback || {}), "@react-native-async-storage/async-storage": false };
    return config;
  },
};

export default nextConfig;
