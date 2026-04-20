import type { Metadata } from "next";
import PlatformShell from "./components/PlatformShell";

export const metadata: Metadata = {
  title: "Win365 · 平台超管後台",
  description: "Platform super-admin console",
};

// The root layout (app/layout.tsx) renders <html>/<body> and nothing else.
// This layout wraps the (platform) route group with its own back-office chrome.
// (platform) is a Next.js route group — it does NOT contribute a URL segment,
// so pages still live at /platform, /platform/..., etc.
//
// In production this whole tree will be served from platform.domain.com via
// middleware rewrite. For dev we just use /platform.

export default function PlatformLayout({ children }: { children: React.ReactNode }) {
  return <PlatformShell>{children}</PlatformShell>;
}
