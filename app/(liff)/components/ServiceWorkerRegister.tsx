"use client";

import { useEffect } from "react";

// Registers the LIFF service worker in production only. We skip dev because
// Next.js HMR and SW caches fight each other — the SW can serve stale chunks
// after a refresh and wipe the next-dev websocket connection.
export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (typeof navigator === "undefined") return;
    if (!("serviceWorker" in navigator)) return;

    // Fire-and-forget; registration failures are not user-actionable and we
    // don't want to block the page on SW install.
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      // Intentionally swallowed: the app still works without a SW, only
      // installability is lost.
    });
  }, []);

  return null;
}
