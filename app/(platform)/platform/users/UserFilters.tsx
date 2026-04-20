"use client";

import type { AgentLine } from "@/app/lib/types";

export type EnabledFilter = "all" | "enabled" | "disabled";

type Props = {
  agentLines: AgentLine[];
  agentLineId: string;
  setAgentLineId: (v: string) => void;
  enabled: EnabledFilter;
  setEnabled: (v: EnabledFilter) => void;
  search: string;
  setSearch: (v: string) => void;
};

export default function UserFilters({
  agentLines,
  agentLineId,
  setAgentLineId,
  enabled,
  setEnabled,
  search,
  setSearch,
}: Props) {
  return (
    <div className="grid gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-3 sm:grid-cols-2 lg:grid-cols-[minmax(220px,1fr)_minmax(120px,auto)_minmax(200px,2fr)]">
      <div className="flex flex-col gap-1">
        <label className="text-xs font-medium text-zinc-700">代理線</label>
        <select
          value={agentLineId}
          onChange={(e) => setAgentLineId(e.target.value)}
          className="h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent sm:h-9"
        >
          <option value="">全部</option>
          {agentLines.map((al) => (
            <option key={al.id} value={al.id}>
              {al.code} · {al.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-xs font-medium text-zinc-700">狀態</label>
        <select
          value={enabled}
          onChange={(e) => setEnabled(e.target.value as EnabledFilter)}
          className="h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent sm:h-9"
        >
          <option value="all">全部</option>
          <option value="enabled">啟用</option>
          <option value="disabled">停用</option>
        </select>
      </div>
      <div className="flex flex-col gap-1 sm:col-span-2 lg:col-span-1">
        <label className="text-xs font-medium text-zinc-700">搜尋</label>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="顯示名稱 / LINE ID"
          className="h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent sm:h-9"
        />
      </div>
    </div>
  );
}
