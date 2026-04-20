// Minimal service worker for PWA installability on win365.mochi.services.
//
// We intentionally do NOT cache any fetch responses — LIFF responses include
// sensitive per-user data (JWT-auth'd API calls, agent-line info, etc.) and
// any offline cache creates cross-session leakage risk if a shared device is
// used. Chrome / Android only require an activated SW with a fetch handler
// registered (can be a no-op) plus a valid manifest for the install prompt.

self.addEventListener("install", () => {
  // Take over immediately so subsequent navigations become controlled.
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

// No-op fetch handler: needed for installability on some browsers, but must
// not intercept with cache. Passing the request through keeps freshness and
// avoids any accidental leakage of cached responses.
self.addEventListener("fetch", () => {
  // Intentionally empty — let the network handle everything normally.
});
