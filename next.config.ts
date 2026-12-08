import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // better-sqlite3 is a native addon: keep it out of the server bundle and
  // let the runtime load it from node_modules.
  serverExternalPackages: ["better-sqlite3"],
};

export default nextConfig;
