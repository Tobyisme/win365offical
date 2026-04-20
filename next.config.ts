import type { NextConfig } from "next";

const API_UPSTREAM = process.env.API_UPSTREAM ?? "http://localhost:8080";

const nextConfig: NextConfig = {
  // Emit a self-contained runtime bundle so Dockerfile.web can ship
  // .next/standalone + .next/static + public/ with no node_modules.
  output: "standalone",
  allowedDevOrigins: [
    "*.ngrok-free.app",
    "*.ngrok.io",
    "*.trycloudflare.com",
    "*.mochi.services",
  ],
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${API_UPSTREAM}/api/v1/:path*`,
      },
      {
        // Admin-proxy namespace. The Go backend handles /api/agent/me/* for
        // sidebar metadata and (in a sibling branch) /api/agent/services/:code/*
        // as a reverse proxy to each service's upstream admin surface.
        source: "/api/agent/:path*",
        destination: `${API_UPSTREAM}/api/agent/:path*`,
      },
      {
        // LINE Messaging API webhook — LINE signs requests so this is a
        // public unauthenticated endpoint handled by the Go backend.
        source: "/webhooks/:path*",
        destination: `${API_UPSTREAM}/webhooks/:path*`,
      },
    ];
  },
};

export default nextConfig;
