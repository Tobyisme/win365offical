"use client";

// Dispatcher for /agent/services/{code}/{tab}. Each known (code, tab) pair
// maps to a component under app/(agent)/agent/services/_tabs/{code}/{slug}.tsx
// which is ported from the upstream service's admin dashboard but talks to
// the win369 admin-proxy (/api/agent/services/{code}/*) instead of the
// upstream API directly. Unknown pairs fall through to a placeholder so an
// accidental typo in the sidebar doesn't 404.

import { use } from "react";
import type { ComponentType } from "react";

import { ServicePrefixProvider } from "@/app/lib/service-prefix";

import SportbotAnalysis from "../../_tabs/sportbot/analysis";
import SportbotRecommended from "../../_tabs/sportbot/recommended";
import SportbotRecords from "../../_tabs/sportbot/records";
import SportbotCodes from "../../_tabs/sportbot/codes";
import SportbotSubscriptions from "../../_tabs/sportbot/subscriptions";
import SportbotAgents from "../../_tabs/sportbot/agents";
import SportbotLottery539 from "../../_tabs/sportbot/lottery539";
import BailineDashboard from "../../_tabs/bailine/dashboard";
import BailineOverview from "../../_tabs/bailine/overview";
import BailineAnalysis from "../../_tabs/bailine/analysis";

type Params = { code: string; tab: string };

const TABS: Record<string, Record<string, ComponentType>> = {
  sportbot: {
    analysis: SportbotAnalysis,
    recommended: SportbotRecommended,
    records: SportbotRecords,
    codes: SportbotCodes,
    subscriptions: SportbotSubscriptions,
    agents: SportbotAgents,
    lottery539: SportbotLottery539,
  },
  bailine: {
    dashboard: BailineDashboard,
    overview: BailineOverview,
    analysis: BailineAnalysis,
  },
};

export default function ServiceAdminTabPage({
  params,
}: {
  params: Promise<Params>;
}) {
  const { code, tab } = use(params);
  const Comp = TABS[code]?.[tab];
  if (!Comp) {
    return (
      <div className="rounded-lg border border-dashed border-zinc-300 bg-white p-8">
        <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
          尚未支援
        </div>
        <h1 className="mt-2 text-xl font-semibold text-zinc-900">
          {code} / {tab}
        </h1>
        <p className="mt-3 max-w-prose text-sm text-zinc-600">
          這個 tab 尚未在 win369 代理後台實作。
        </p>
      </div>
    );
  }
  return (
    <ServicePrefixProvider prefix={`/api/agent/services/${code}`}>
      <Comp />
    </ServicePrefixProvider>
  );
}
