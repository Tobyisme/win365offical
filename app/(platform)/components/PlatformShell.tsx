"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

import AdminLoginModal from "./AdminLoginModal";
import { PlatformAuthProvider, usePlatformAuth } from "./AuthContext";
import Sidebar from "./Sidebar";
import Topbar from "./Topbar";

// Client-side shell: provides auth context, renders the forced login modal
// when not authed, and the back-office chrome + page content when authed.

export default function PlatformShell({ children }: { children: React.ReactNode }) {
  return (
    <PlatformAuthProvider>
      <ShellInner>{children}</ShellInner>
    </PlatformAuthProvider>
  );
}

function ShellInner({ children }: { children: React.ReactNode }) {
  const { isAuthed } = usePlatformAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const pathname = usePathname();

  // Auto-close the mobile drawer on route change so the user isn't left with
  // the sheet open after tapping a nav link.
  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  // Lock body scroll while drawer is open on mobile.
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (sidebarOpen) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = prev;
      };
    }
  }, [sidebarOpen]);

  return (
    // Force light zinc-50 background regardless of the root dark body styles
    // (globals.css is shared across LIFF / agent / platform and is off-limits).
    <div className="min-h-screen bg-zinc-50 text-zinc-900 [background-image:none]">
      {/* Shell is always mounted — the login modal just overlays it when needed.
          This preserves layout state and avoids a flash on successful login. */}
      <div className={isAuthed ? "" : "pointer-events-none select-none blur-sm"} aria-hidden={!isAuthed}>
        <div className="flex min-h-screen">
          {/* Mobile backdrop */}
          {sidebarOpen && (
            <button
              type="button"
              aria-label="關閉選單"
              onClick={() => setSidebarOpen(false)}
              className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm md:hidden"
            />
          )}

          {/* Sidebar wrapper: fixed drawer on mobile, static column on md+.
              The [&>aside]:!flex arbitrary variant forces the inner Sidebar
              aside (which is hidden by default below md) to render while we
              slide it in. Tailwind's own md:flex wins at md+ so desktop is
              unchanged. */}
          <div
            className={[
              "fixed inset-y-0 left-0 z-50 transition-transform duration-200 ease-out",
              "md:sticky md:top-0 md:z-auto md:h-screen md:translate-x-0 md:self-start md:transition-none",
              "[&>aside]:!flex",
              sidebarOpen ? "translate-x-0" : "-translate-x-full",
            ].join(" ")}
          >
            <Sidebar />
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            <Topbar onMenuClick={() => setSidebarOpen(true)} />
            <main className="flex-1 p-4 sm:p-6 md:p-8">{children}</main>
          </div>
        </div>
      </div>

      {!isAuthed && <AdminLoginModal />}
    </div>
  );
}
