"use client";

// Placeholder page for /agent/services/{code}/{tab}. The real UI for each
// service's admin tabs is ported in Phase-3 from the upstream sportbot /
// bailine dashboards; this stub exists now so the AgentShell sidebar can
// navigate to a real, routable URL in Phase-2.
//
// Client component because:
//  - params in Next.js 16 is a Promise (see
//    node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/dynamic-routes.md),
//    and the useAgentAuth / AgentShell client boundary means the rest of the
//    agent tree is already client-side. Rendering this as a server component
//    would require awaiting params and adding a new server boundary for no
//    gain — once Phase-3 adds real data fetching, most of it will call
//    apiFetch from the client anyway.

import { use } from "react";

type Params = { code: string; tab: string };

export default function ServiceAdminPlaceholderPage({
  params,
}: {
  params: Promise<Params>;
}) {
  // React's `use` hook unwraps the Promise in a client component. Matches the
  // Next.js 16 guidance for dynamic segments in client pages.
  const { code, tab } = use(params);

  return (
    <div className="rounded-lg border border-dashed border-zinc-300 bg-white p-8">
      <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
        Phase 3 placeholder
      </div>
      <h1 className="mt-2 text-xl font-semibold text-zinc-900">
        {code} / {tab}
      </h1>
      <p className="mt-3 max-w-prose text-sm leading-relaxed text-zinc-600">
        TODO: {code}.{tab} will be ported from upstream.
      </p>
      <p className="mt-1 max-w-prose text-xs text-zinc-500">
        This page is wired to the admin-proxy namespace but does not yet fetch
        anything from{" "}
        <code>{`/api/agent/services/${code}/*`}</code>.
      </p>
    </div>
  );
}
