// url-safety.ts — shared guard for URLs that we hand back to the browser
// (via window.open / window.location / anchor hrefs). Anything we let through
// must be an http(s) absolute URL or a same-origin relative URL that resolves
// to http(s). Blocks javascript:, data:, vbscript:, file:, about:, etc., which
// would otherwise execute script or leak via navigations when platform admins
// type (or paste) the wrong value into a service's launch_url / icon_url.
//
// Use for defense-in-depth — the canonical fix is server-side validation, but
// the browser is the last line before the attacker's payload runs.

const SAFE_PROTOCOLS = new Set(["http:", "https:"]);

// isSafeExternalURL returns true when `raw` parses as a URL whose resolved
// protocol is http: or https:. Relative URLs are resolved against a base
// (window.location on the client, or the provided base) so "/foo" still
// counts as safe. Returns false for empty/whitespace input, unparseable
// strings, or dangerous schemes like javascript: / data: / vbscript:.
export function isSafeExternalURL(raw: string | null | undefined, base?: string): boolean {
  if (raw == null) return false;
  const trimmed = String(raw).trim();
  if (!trimmed) return false;

  // Pick a base: caller-provided, else current page on client, else a dummy
  // https origin so relative URLs can still resolve during SSR / validation.
  const resolvedBase =
    base ??
    (typeof window !== "undefined" && window.location ? window.location.href : "https://invalid.local/");

  try {
    const url = new URL(trimmed, resolvedBase);
    return SAFE_PROTOCOLS.has(url.protocol);
  } catch {
    return false;
  }
}
