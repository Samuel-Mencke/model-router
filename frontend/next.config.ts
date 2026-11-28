import type { NextConfig } from "next"

const backend = process.env.MODEL_ROUTER_BACKEND || "http://127.0.0.1:10554"

const nextConfig: NextConfig = {
  poweredByHeader: false,
  distDir: process.env.NEXT_BUILD_DIR || ".next",
  experimental: { cpus: 1, webpackMemoryOptimizations: true },
  reactStrictMode: true,
  async rewrites() {
    return [
      { source: "/v1/:path*", destination: backend + "/v1/:path*" },
      { source: "/admin-api/:path*", destination: backend + "/admin-api/:path*" },
      { source: "/health", destination: backend + "/health" }
    ]
  }
}

export default nextConfig
