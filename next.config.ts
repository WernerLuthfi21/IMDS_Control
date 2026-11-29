import type { NextConfig } from "next";
import { securityHeaders } from "./lib/security/headers";

const dev = process.env.NODE_ENV !== "production";
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const nextConfig: NextConfig = {
  output: "standalone",
  turbopack: {rules:{"imds-tracker.html":{loaders:["./scripts/tracker-report-loader.cjs"],as:"*.js"}}},
  webpack(config) {
    config.module.rules.push({test:/imds-tracker\.html$/,use:[require.resolve("./scripts/tracker-report-loader.cjs")]});
    return config;
  },
  serverExternalPackages: ["exceljs"],
  poweredByHeader: false,
  outputFileTracingIncludes: { "/api/comm/relay": ["./tools/wa-relay/index.mjs", "./tools/wa-relay/package.json", "./tools/wa-relay/package-lock.json"], "/imds-tracker": ["./private/imds-tracker.html", "./private/shared-master-sync.js", "./private/whatsapp-core.js"] },
  experimental: { serverActions: { bodySizeLimit: "20mb" } },
  async headers() {
    return [
      // App pages: the CSP with a per-request nonce comes from proxy.ts; API routes need no CSP.
      { source: "/((?!imds-tracker|embed/).*)", headers: securityHeaders({ dev, supabaseUrl, csp: false }) },
      // Pages shown inside the Tracker (same origin): SAMEORIGIN framing, CSP frame-ancestors 'self' from proxy.ts.
      { source: "/embed/:path*", headers: securityHeaders({ dev, supabaseUrl, csp: false, embed: true }) },
      { source: "/imds-tracker/:path*", headers: securityHeaders({ dev, supabaseUrl, tracker: true }) },
      { source: "/imds-tracker", headers: securityHeaders({ dev, supabaseUrl, tracker: true }) }
    ];
  }
};
export default nextConfig;
