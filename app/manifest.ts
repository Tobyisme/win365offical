import type { MetadataRoute } from "next";

// Web App Manifest for the LIFF member-facing subdomain (win365.mochi.services).
// proxy.ts is responsible for 404-ing this route on agent/platform hosts so
// admin consoles don't accidentally advertise the member PWA identity.
//
// Theme and background colors match globals.css --background so the OS splash
// screen blends with the first paint instead of flashing white.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Win365",
    short_name: "Win365",
    description: "Win365 － 遊戲分析服務平台",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0D1220",
    theme_color: "#0D1220",
    orientation: "portrait",
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512-maskable.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
