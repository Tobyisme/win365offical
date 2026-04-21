"use client";

// Super-admin dispatcher for /platform/services/{code}/{tab}. Mirrors the
// agent dispatcher in app/(agent)/agent/services/[code]/[tab]/page.tsx but
// (a) routes API traffic through `/api/platform/services/{code}` so the Go
// backend skips X-Agent-Scope injection and the upstream returns cross-line
// data, and (b) exposes the superset tab list (stats, subscriptions, agents,
// etc.) that the agent-line view intentionally hides.

import { use } from "react";
import type { ComponentType } from "react";

import { ServicePrefixProvider } from "@/app/lib/service-prefix";

import SportbotAnalysis from "@/app/(agent)/agent/services/_tabs/sportbot/analysis";
import SportbotRecommended from "@/app/(agent)/agent/services/_tabs/sportbot/recommended";
import SportbotRecords from "@/app/(agent)/agent/services/_tabs/sportbot/records";
import SportbotCodes from "@/app/(agent)/agent/services/_tabs/sportbot/codes";
import SportbotSubscriptions from "@/app/(agent)/agent/services/_tabs/sportbot/subscriptions";
import SportbotAgents from "@/app/(agent)/agent/services/_tabs/sportbot/agents";
import SportbotLottery539 from "@/app/(agent)/agent/services/_tabs/sportbot/lottery539";
import BailineDashboard from "@/app/(agent)/agent/services/_tabs/bailine/dashboard";
import BailineOverview from "@/app/(agent)/agent/services/_tabs/bailine/overview";
import BailineAnalysis from "@/app/(agent)/agent/services/_tabs/bailine/analysis";
import BailineStats from "@/app/(agent)/agent/services/_tabs/bailine/stats";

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
    stats: BailineStats,
  },
};

export default function PlatformServiceTabPage({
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
          這個 tab 尚未在 win369 超管後台實作。
        </p>
      </div>
    );
  }
  return (
    <ServicePrefixProvider prefix={`/api/platform/services/${code}`}>
      <Comp />
    </ServicePrefixProvider>
  );
}
