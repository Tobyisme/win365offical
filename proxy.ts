import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// Host→scope routing and cross-scope isolation.
//
// Three public subdomains share this one Next.js app:
//   win365.mochi.services     → LIFF (member-facing)
//   agent.mochi.services      → agent-line admin
//   platform.mochi.services   → super-admin
//
// Each subdomain has its own JWT sitting in its own localStorage (browsers
// partition storage per origin). If we let e.g. win365.mochi.services render
// /platform/login, an attacker can phish a super-admin into typing platform
// credentials on the LIFF origin — the resulting admin JWT lands in the LIFF
// origin's storage, where LIFF-scope XSS can read it. So we strictly pin each
// host to its own path prefix here and 404 anything else.
//
// Localhost / previews / unrecognized hosts fall through (we can't guess the
// operator's dev setup) so local dev keeps working without config.

const PLATFORM_PREFIX = "/platform";
const AGENT_PREFIX = "/agent";

// PWA assets belong exclusively to the LIFF (win365) scope — installing the
// member PWA from an admin host would blur which subdomain the user thinks
// they're interacting with. Admin subdomains must 404 these so browsers can't
// discover them.
const LIFF_ONLY_EXACT = new Set<string>([
  "/manifest.webmanifest",
  "/sw.js",
]);

// Shared infrastructure paths every host is allowed to reach. `/api` and
// `/webhooks` are already excluded by the matcher but we keep them listed
// for clarity. `/uploads/*` serves admin-uploaded service icons which LIFF
// users must be able to render.
const SHARED_ALLOWED_PREFIXES = [
  "/_next/",
  "/uploads/",
];

// Exact shared files (icons, logos, metadata). Listed instead of extension
// globbing so we don't accidentally allow `/platform/foo.png` to bypass.
const SHARED_ALLOWED_EXACT = new Set<string>([
  "/favicon.ico",
  "/icon.png",
  "/logo.png",
  "/logo-full.png",
  "/dlgbet-reference.png",
]);

function isSharedAsset(pathname: string): boolean {
  if (SHARED_ALLOWED_EXACT.has(pathname)) return true;
  for (const prefix of SHARED_ALLOWED_PREFIXES) {
    if (pathname.startsWith(prefix)) return true;
  }
  return false;
}

function isAdminPath(pathname: string): boolean {
  return (
    pathname === PLATFORM_PREFIX ||
    pathname.startsWith(`${PLATFORM_PREFIX}/`) ||
    pathname === AGENT_PREFIX ||
    pathname.startsWith(`${AGENT_PREFIX}/`)
  );
}

// subdomainOf returns the leftmost label of the host (no port). "platform"
// for "platform.mochi.services", "localhost" for "localhost", etc. We only
// treat the recognized admin/LIFF subdomains as "scoped"; everything else
// (localhost, *.ngrok, tunnels) falls through with no rewriting.
function subdomainOf(host: string): string {
  return host.split(":")[0].split(".")[0];
}

function notFound(): NextResponse {
  // Return an empty 404 response — we don't rewrite to a route because the
  // attacker-controlled path might then get rendered by a different scope.
  // Keeping the URL intact still lets the victim see what was blocked.
  return new NextResponse(null, { status: 404 });
}

export function proxy(request: NextRequest) {
  const host = (request.headers.get("host") ?? "").toLowerCase();
  const pathname = request.nextUrl.pathname;
  const subdomain = subdomainOf(host);

  // Gate LIFF-only PWA assets before any subdomain-specific rewriting so the
  // admin hosts can't reach them via their implicit rewrite branches.
  if (LIFF_ONLY_EXACT.has(pathname)) {
    if (subdomain === "platform" || subdomain === "agent") return notFound();
    // win365 and unknown hosts (localhost/dev/preview) fall through to serve.
  }

  // Platform super-admin: only /platform/* and shared assets.
  if (subdomain === "platform") {
    if (isSharedAsset(pathname)) return NextResponse.next();
    if (pathname.startsWith(PLATFORM_PREFIX)) return NextResponse.next();
    // Rewrite bare "/" (and anything outside /agent) into /platform/* so the
    // subdomain's root lands on the admin console.
    if (!pathname.startsWith(AGENT_PREFIX)) {
      const url = request.nextUrl.clone();
      url.pathname = `${PLATFORM_PREFIX}${pathname === "/" ? "" : pathname}`;
      return NextResponse.rewrite(url);
    }
    // platform.* asking for /agent/* is cross-scope — block.
    return notFound();
  }

  // Agent-line admin: only /agent/* and shared assets.
  if (subdomain === "agent") {
    if (isSharedAsset(pathname)) return NextResponse.next();
    if (pathname.startsWith(AGENT_PREFIX)) return NextResponse.next();
    if (!pathname.startsWith(PLATFORM_PREFIX)) {
      const url = request.nextUrl.clone();
      url.pathname = `${AGENT_PREFIX}${pathname === "/" ? "" : pathname}`;
      return NextResponse.rewrite(url);
    }
    // agent.* asking for /platform/* is cross-scope — block.
    return notFound();
  }

  // LIFF (win365.mochi.services) — must never reach /platform/* or /agent/*
  // because those pages would store admin tokens in the LIFF origin's
  // localStorage on successful login.
  if (subdomain === "win365") {
    if (isAdminPath(pathname)) {
      return notFound();
    }
    return NextResponse.next();
  }

  // Any other host (localhost, ngrok/cloudflare tunnels, preview domains,
  // IP access) — no subdomain-based scoping, let the request through so dev
  // and preview environments keep functioning as before.
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next|favicon.ico|.*\\.(?:png|jpg|svg|webp|ico)$).*)"],
};
