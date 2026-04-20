import type { Metadata, Viewport } from "next";

import Footer from "../components/Footer";
import Header from "../components/Header";
import MobileBottomNav from "../components/MobileBottomNav";
import { LiffAuthProvider } from "./components/AuthContext";
import DisabledUserModal from "./components/DisabledUserModal";
import InstallPrompt from "./components/InstallPrompt";
import ServiceWorkerRegister from "./components/ServiceWorkerRegister";

// PWA wiring scoped to this LIFF route group — agent/platform layouts stay
// untouched and their hosts are additionally blocked from /manifest.webmanifest
// and /sw.js at the proxy layer.
export const metadata: Metadata = {
  // Absolute base so openGraph.url / image URLs resolve correctly when LINE,
  // iMessage, etc. fetch previews. Override via NEXT_PUBLIC_SITE_URL if the
  // host ever moves off win365.mochi.services.
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ?? "https://win365.mochi.services",
  ),
  title: { default: "Win365", template: "%s · Win365" },
  description: "Win365 － 遊戲分析服務平台，一個入口，連通所有合作平台。",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Win365",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icon-192.png", sizes: "192x192", type: "image/png" }],
  },
  // Share previews. The actual og:image / twitter:image URL is emitted by
  // Next.js from opengraph-image.tsx co-located in this route segment — we
  // only supply the surrounding text here.
  openGraph: {
    type: "website",
    locale: "zh_TW",
    siteName: "Win365",
    title: "Win365 － 遊戲分析服務平台",
    description: "一個入口，連通所有合作平台。用 LINE 登入一次，後續所有合作平台都能一鍵進入。",
    url: "/",
  },
  twitter: {
    card: "summary_large_image",
    title: "Win365 － 遊戲分析服務平台",
    description: "一個入口，連通所有合作平台。",
  },
};

export const viewport: Viewport = {
  themeColor: "#0D1220",
  // viewportFit: "cover" 才會讓 env(safe-area-inset-*) 在 iOS 回傳真實值；
  // 缺它底部 nav 的 safe-area padding 永遠是 0、home indicator 會壓到內容。
  viewportFit: "cover",
};

export default function LiffLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <LiffAuthProvider>
      <div className="min-h-dvh flex flex-col pb-[calc(3.25rem+env(safe-area-inset-bottom))] lg:pb-0">
        <Header />
        <main className="flex-1">{children}</main>
        <Footer />
        <MobileBottomNav />
      </div>
      <DisabledUserModal />
      <InstallPrompt />
      <ServiceWorkerRegister />
    </LiffAuthProvider>
  );
}
