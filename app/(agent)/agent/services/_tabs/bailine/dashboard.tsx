"use client";

// bailine / dashboard — ported from upstream BacDashboardTab.tsx.
//
// Data-layer diff vs. upstream: we use the shared apiFetch client (via the
// _lib/api wrapper) so cookie auth + 401 refresh happen for free, and the
// dashboard WebSocket is the same-origin proxy at
// /api/agent/services/bailine/ws/dashboard. No Authorization/Bearer on the
// client.
//
// Presentation diff: upstream leaned on framer-motion for enter/exit
// animation, a shared <Card /> primitive, and lucide-react icons. win369
// doesn't ship any of those, so we inline a Card surface and the handful of
// glyphs we actually use, and skip the layout animations entirely — static
// Tailwind transitions suffice. Colours also moved from the upstream slate
// palette to win369's lighter zinc/emerald/rose mix for consistency with the
// rest of the agent console.

import { useEffect, useState } from "react";

import { bailineApi } from "./_lib/api";
import type {
  BacAccuracyMap,
  BacSession,
  BacTimerInfo,
  BacWsTableState,
} from "./_lib/api";
import {
  useBailineWs,
  type DashboardPrediction,
  type WsCommand,
} from "./_lib/useBailineWs";

/* ───────── helpers ───────── */

function tableLabel(id: string): string {
  const num = id.replace(/\D/g, "");
  return num || id;
}

function resultColor(val: string): string {
  if (val === "player" || val === "閒") return "text-sky-600";
  if (val === "banker" || val === "莊") return "text-rose-600";
  if (val === "tie" || val === "和") return "text-emerald-600";
  return "text-zinc-400";
}

function resultBg(val: string): string {
  if (val === "player" || val === "閒") return "bg-sky-50 border-sky-200";
  if (val === "banker" || val === "莊") return "bg-rose-50 border-rose-200";
  if (val === "tie" || val === "和") return "bg-emerald-50 border-emerald-200";
  return "bg-zinc-50 border-zinc-200";
}

function resultLabel(val: string): string {
  if (val === "player") return "閒";
  if (val === "banker") return "莊";
  if (val === "tie") return "和";
  return val;
}

function sessionTypeLabel(type: string): string {
  if (type === "follow") return "跟牌";
  if (type === "scan") return "掃描";
  if (type === "auto_scan") return "自動掃";
  return type;
}

function sessionTypeBg(type: string): string {
  if (type === "follow") return "bg-sky-100 text-sky-700";
  if (type === "scan") return "bg-violet-100 text-violet-700";
  if (type === "auto_scan") return "bg-amber-100 text-amber-700";
  return "bg-zinc-100 text-zinc-600";
}

function strengthColor(v: number): string {
  if (v >= 70) return "bg-emerald-500";
  if (v >= 40) return "bg-amber-500";
  return "bg-rose-500";
}

function accuracyBg(rate: number, count: number): string {
  if (count < 3) return "bg-zinc-100 text-zinc-400";
  if (rate >= 0.65) return "bg-emerald-100 text-emerald-700";
  if (rate >= 0.45) return "bg-amber-100 text-amber-700";
  return "bg-rose-100 text-rose-700";
}

function formatDuration(ms: number): string {
  const totalMin = Math.floor(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h > 0) return `${h}h${m}m`;
  return `${m}m`;
}

function platformLabel(p?: string): string {
  if (p === "mt") return "MT";
  if (p === "dg") return "DG";
  return "";
}

/* ───────── inline UI primitives ───────── */

function Card({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-md border border-zinc-200 bg-white">
      <header className="flex items-start justify-between gap-2 border-b border-zinc-100 px-4 py-3">
        <div>
          <h3 className="text-sm font-semibold text-zinc-900">{title}</h3>
          {description && (
            <p className="mt-0.5 text-xs text-zinc-500">{description}</p>
          )}
        </div>
        {action}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

/* ───────── Sub-components ───────── */

function TableCard({ table }: { table: BacWsTableState }) {
  const isActive = table.event === "show_poker";
  return (
    <div
      className={[
        "rounded-md border px-3 py-2.5 transition-colors",
        isActive
          ? "border-amber-300 bg-amber-50"
          : "border-zinc-200 bg-white",
      ].join(" ")}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-zinc-900">
            #{tableLabel(table.table_id)}
          </span>
          {isActive && (
            <span
              className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500"
              aria-hidden="true"
            />
          )}
        </div>
        <span className="text-[10px] text-zinc-400">
          {table.totalplayers} 人
        </span>
      </div>
      <div className="mt-1.5 flex items-center gap-x-3 text-xs text-zinc-500">
        <span>
          靴 {table.shoe} · 局 {table.round}
        </span>
        <span className="truncate text-zinc-400">{table.dealer}</span>
      </div>
    </div>
  );
}

function PredictionItem({ pred }: { pred: DashboardPrediction }) {
  const winner = pred.winnerLabel || resultLabel(pred.winner);
  const predLabel = pred.prediction?.predLabel ?? "";
  const predText = resultLabel(predLabel);
  const strength = pred.prediction?.strength ?? 0;
  const shoeType = pred.prediction?.shoeType ?? "";

  return (
    <div className={`rounded-md border px-3 py-2.5 ${resultBg(pred.winner)}`}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-zinc-700">
            #{tableLabel(pred.tableId)}
          </span>
          <span className="text-[10px] text-zinc-400">
            {pred.shoe}-{pred.round}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {pred.sessionType && (
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${sessionTypeBg(pred.sessionType)}`}
            >
              {sessionTypeLabel(pred.sessionType)}
            </span>
          )}
          {shoeType && (
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500">
              {shoeType}
            </span>
          )}
          {pred.isCorrect === true && (
            <span className="text-xs font-semibold text-emerald-600">✓</span>
          )}
          {pred.isCorrect === false && (
            <span className="text-xs font-semibold text-rose-600">✕</span>
          )}
        </div>
      </div>

      <div className="mt-1.5 flex items-center gap-3">
        <div className="flex items-center gap-1.5 text-xs">
          <span className="text-zinc-400">結果</span>
          <span className={`font-bold ${resultColor(pred.winner)}`}>{winner}</span>
        </div>
        <div className="flex items-center gap-1.5 text-xs">
          <span className="text-zinc-400">預測</span>
          <span className={`font-bold ${resultColor(predLabel)}`}>{predText}</span>
        </div>
      </div>

      <div className="mt-1.5 flex items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-100">
          <div
            className={`h-full rounded-full transition-all ${strengthColor(strength)}`}
            style={{ width: `${Math.round(strength)}%` }}
          />
        </div>
        <span className="w-8 text-right text-[10px] font-semibold text-zinc-600">
          {Math.round(strength)}%
        </span>
      </div>
    </div>
  );
}

function SessionItem({
  session,
  timer,
  onCommand,
}: {
  session: BacSession;
  timer?: BacTimerInfo;
  onCommand: (cmd: WsCommand) => void;
}) {
  const elapsed = Date.now() - session.startedAt;
  const isPaused = session.paused === true;
  const isWarning = timer?.action === "warning";

  const tone = isPaused
    ? "border-amber-200 bg-amber-50"
    : isWarning
      ? "border-orange-200 bg-orange-50"
      : "border-zinc-200 bg-white";

  return (
    <div className={`rounded-md border px-3 py-2.5 ${tone}`}>
      <div className="flex items-center justify-between">
        <div className="flex min-w-0 items-center gap-2">
          <span className="max-w-[120px] truncate text-xs font-semibold text-zinc-700">
            {session.displayName ||
              (session.userId ? `${session.userId.slice(0, 8)}…` : "—")}
          </span>
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${sessionTypeBg(session.type)}`}
          >
            {sessionTypeLabel(session.type)}
          </span>
          {isPaused && (
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
              已暫停
            </span>
          )}
          {session.platform && (
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600">
              {platformLabel(session.platform)}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {isPaused ? (
            <button
              type="button"
              onClick={() =>
                onCommand({
                  action: "resume_session",
                  userId: session.userId,
                  sessionType: session.type,
                })
              }
              className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100"
              title="恢復"
            >
              ▶ 恢復
            </button>
          ) : (
            <button
              type="button"
              onClick={() =>
                onCommand({
                  action: "pause_session",
                  userId: session.userId,
                  sessionType: session.type,
                })
              }
              className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-700 hover:bg-amber-100"
              title="暫停"
            >
              ❙❙ 暫停
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              onCommand({
                action: "stop_session",
                userId: session.userId,
                sessionType: session.type,
              })
            }
            className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100"
            title="停止"
          >
            ■ 停止
          </button>
        </div>
      </div>

      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
        {session.tableId && <span>桌 #{tableLabel(session.tableId)}</span>}
        <span>已運行 {formatDuration(elapsed)}</span>
        {timer && (
          <span
            className={`font-medium ${isWarning ? "text-orange-700" : "text-zinc-600"}`}
          >
            {isWarning ? "⚠ " : "⏲ "}
            剩 {timer.remaining.hours}h{timer.remaining.minutes}m
          </span>
        )}
      </div>
    </div>
  );
}

function FactorHeatmap({ data }: { data: BacAccuracyMap }) {
  const tableIds = Object.keys(data);
  if (tableIds.length === 0) {
    return <p className="py-6 text-center text-xs text-zinc-400">無因子數據</p>;
  }

  const allFactors = Array.from(
    new Set(tableIds.flatMap((tid) => Object.keys(data[tid]))),
  );

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[11px]">
        <thead>
          <tr className="text-zinc-400">
            <th className="pb-1.5 pr-2 text-left font-semibold">桌</th>
            {allFactors.map((f) => (
              <th
                key={f}
                className="px-1 pb-1.5 text-center font-semibold"
              >
                {f}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {tableIds.sort().map((tid) => (
            <tr key={tid}>
              <td className="py-1 pr-2 font-semibold text-zinc-700">
                #{tableLabel(tid)}
              </td>
              {allFactors.map((factorName) => {
                const factor = data[tid]?.[factorName];
                if (!factor) {
                  return (
                    <td key={factorName} className="px-1 py-1 text-center">
                      <span className="inline-block rounded bg-zinc-50 px-1.5 py-1 text-zinc-300">
                        —
                      </span>
                    </td>
                  );
                }
                const rate = factor.total > 0 ? factor.hits / factor.total : 0;
                return (
                  <td key={factorName} className="px-1 py-1 text-center">
                    <span
                      className={`inline-block rounded px-1.5 py-1 font-semibold ${accuracyBg(rate, factor.total)}`}
                      title={`${factor.hits}/${factor.total}`}
                    >
                      {factor.total < 3 ? "—" : `${Math.round(rate * 100)}%`}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ───────── Main ───────── */

export default function BailineDashboardTab() {
  const {
    connected,
    tables,
    predictions,
    sessions,
    accuracy,
    timers,
    lastAck,
    sendCommand,
  } = useBailineWs();

  const [scanRunning, setScanRunning] = useState(false);
  const [scanLoading, setScanLoading] = useState(true);
  const [ackToast, setAckToast] = useState("");

  useEffect(() => {
    let cancelled = false;
    bailineApi.scan
      .status()
      .then((res) => {
        if (!cancelled) setScanRunning(res.running);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setScanLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!lastAck) return;
    const actionLabels: Record<string, string> = {
      pause_session: "暫停",
      resume_session: "恢復",
      stop_session: "停止",
    };
    const label = actionLabels[lastAck.action] ?? lastAck.action;
    setAckToast(lastAck.success ? `${label}成功` : `${label}失敗`);
    const t = setTimeout(() => setAckToast(""), 2500);
    return () => clearTimeout(t);
  }, [lastAck]);

  const toggleScan = async () => {
    setScanLoading(true);
    try {
      if (scanRunning) {
        await bailineApi.scan.stop();
        setScanRunning(false);
      } else {
        await bailineApi.scan.start();
        setScanRunning(true);
      }
    } catch {
      const res = await bailineApi.scan
        .status()
        .catch(() => ({ running: scanRunning }));
      setScanRunning(res.running);
    } finally {
      setScanLoading(false);
    }
  };

  const tableList = Array.from(tables.values()).sort((a, b) =>
    a.table_id.localeCompare(b.table_id),
  );

  const pausedSessions = sessions.filter((s) => s.paused);

  return (
    <div className="space-y-4">
      {/* Status bar */}
      <div className="flex flex-wrap items-center gap-4 rounded-md border border-zinc-200 bg-white px-4 py-3">
        <div className="flex items-center gap-1.5">
          <span
            className={[
              "inline-block h-2 w-2 rounded-full",
              connected ? "bg-emerald-500" : "bg-rose-500",
            ].join(" ")}
          />
          <span
            className={[
              "text-xs font-medium",
              connected ? "text-emerald-700" : "text-rose-700",
            ].join(" ")}
          >
            {connected ? "已連線" : "離線"}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-zinc-500">
            {sessions.length} 個 session
            {pausedSessions.length > 0 && (
              <span className="text-amber-600">
                {" "}
                ({pausedSessions.length} 暫停)
              </span>
            )}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-zinc-500">
            {tableList.length} 桌運行中
          </span>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <span
            className={`text-xs font-medium ${scanRunning ? "text-amber-700" : "text-zinc-500"}`}
          >
            {scanLoading ? "..." : scanRunning ? "全掃學習中" : "全掃已停止"}
          </span>
          <button
            type="button"
            onClick={() => void toggleScan()}
            disabled={scanLoading}
            className={[
              "inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50",
              scanRunning
                ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100",
            ].join(" ")}
          >
            {scanLoading ? "…" : scanRunning ? "停止" : "啟動"}
          </button>
        </div>
      </div>

      {/* Main layout */}
      <div className="grid gap-4 xl:grid-cols-[1fr_1fr_1fr]">
        <div className="space-y-4">
          <Card title="桌台總覽" description={`${tableList.length} 桌`}>
            {tableList.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-400">
                {connected ? "等待桌台數據..." : "未連線"}
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {tableList.map((t) => (
                  <TableCard key={t.table_id} table={t} />
                ))}
              </div>
            )}
          </Card>

          <Card title="用戶 Session" description={`${sessions.length} 個`}>
            {sessions.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-400">
                目前無活躍 session
              </p>
            ) : (
              <div className="max-h-[400px] space-y-2 overflow-y-auto pr-1">
                {sessions.map((s) => (
                  <SessionItem
                    key={`${s.userId}-${s.type}-${s.tableId ?? ""}`}
                    session={s}
                    timer={timers.get(s.userId)}
                    onCommand={sendCommand}
                  />
                ))}
              </div>
            )}
          </Card>
        </div>

        <Card title="即時預測流" description="最新 100 筆">
          {predictions.length === 0 ? (
            <p className="py-6 text-center text-xs text-zinc-400">
              等待預測數據...
            </p>
          ) : (
            <div className="max-h-[600px] space-y-2 overflow-y-auto pr-1">
              {predictions.map((pred, i) => (
                <PredictionItem
                  key={`${pred.tableId}-${pred.shoe}-${pred.round}-${i}`}
                  pred={pred}
                />
              ))}
            </div>
          )}
        </Card>

        <Card title="因子權重熱力圖" description="每桌因子命中率 / 自適應權重">
          <FactorHeatmap data={accuracy} />
        </Card>
      </div>

      {ackToast && (
        <div className="fixed bottom-6 right-6 z-50 rounded-md border border-zinc-200 bg-white px-4 py-2.5 text-sm font-medium text-zinc-800 shadow-lg">
          {ackToast}
        </div>
      )}
    </div>
  );
}
