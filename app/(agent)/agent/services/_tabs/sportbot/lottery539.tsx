"use client";

// Ported from sportbot Lottery539Tab.tsx. Reads draw history through the
// admin proxy and can re-trigger sync. Upstream had an optional
// onSidebarContentChange prop for a shared-layout sidebar; win369 renders
// this tab with no props, so the sidebar blocks fall back to inline
// rendering underneath the main matrix (they render in the aside column
// same as upstream did when the callback was absent).

import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { apiFetch, ApiError } from "@/app/lib/api";
import { useServicePrefix } from "@/app/lib/service-prefix";

// --- Types (inlined) ---
interface Lottery539Draw {
  id: number;
  draw_term: string;
  draw_date: string;
  numbers: number[];
  raw_payload: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

interface Lottery539Response {
  month: string | null;
  months: number | null;
  start_date: string;
  end_date: string;
  draws: Lottery539Draw[];
  count: number;
  latest_draw: Lottery539Draw | null;
}

type RangeMode = "1m" | "3m" | "6m" | "custom";
type StrategyKind =
  | "number"
  | "parity"
  | "range"
  | "repeated"
  | "consecutive"
  | "latest";
type MatrixLayout = {
  columnsToShow: number;
  bodyFontSize: number;
  headerFontSize: number;
  numberFontSize: number;
  rowHeight: number;
};
type ActiveStrategy =
  | { key: string; kind: "number"; label: string; number: number }
  | { key: string; kind: "parity"; label: string; parity: "odd" | "even" }
  | { key: string; kind: "range"; label: string; min: number; max: number }
  | { key: string; kind: "repeated"; label: string }
  | { key: string; kind: "consecutive"; label: string }
  | { key: string; kind: "latest"; label: string };

type Lottery539Options = {
  month?: string;
  months?: 1 | 3 | 6;
  startDate?: string;
  endDate?: string;
};

// --- Inline icons (replace lucide-react) ---
function IconCalendar({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );
}
function IconLoader({ size = 15, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-6.22-8.56" />
    </svg>
  );
}
function IconRefresh({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 0 1 15.5-6.36L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-15.5 6.36L3 16" />
      <path d="M3 21v-5h5" />
    </svg>
  );
}
function IconSparkles({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3l1.9 4.8L18.8 10l-4.9 1.9L12 17l-1.9-5.1L5 10l4.9-2.2L12 3z" />
    </svg>
  );
}

const INPUT_CLASS =
  "h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent";
const BTN_PRIMARY =
  "inline-flex items-center h-10 px-3 rounded-md bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 disabled:opacity-50";
const BTN_SECONDARY =
  "inline-flex items-center h-10 px-3 rounded-md border border-zinc-300 bg-white text-zinc-700 text-sm font-medium hover:bg-zinc-50 disabled:opacity-50";

// --- Date helpers ---
function currentMonthValue() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function todayValue() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function startOfMonthValue() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
}

function formatDrawDate(value: string) {
  try {
    return new Intl.DateTimeFormat("zh-TW", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone: "Asia/Taipei",
    }).format(new Date(`${value}T00:00:00+08:00`));
  } catch {
    return value;
  }
}

function weekdayLabel(value: string) {
  const labels = ["日", "一", "二", "三", "四", "五", "六"];
  try {
    const weekday = new Date(`${value}T00:00:00+08:00`).getDay();
    return labels[weekday] ?? "-";
  } catch {
    return "-";
  }
}

// --- Query-string helpers (mirror of upstream api.lottery539.list / sync) ---
function buildLottery539Query(options?: Lottery539Options): string {
  if (!options) return "";
  const params = [
    options.month ? `month=${encodeURIComponent(options.month)}` : "",
    options.months ? `months=${options.months}` : "",
    options.startDate ? `start_date=${encodeURIComponent(options.startDate)}` : "",
    options.endDate ? `end_date=${encodeURIComponent(options.endDate)}` : "",
  ].filter(Boolean);
  return params.length ? `?${params.join("&")}` : "";
}

function NumberBall({ value, active = false }: { value: number; active?: boolean }) {
  return (
    <span
      className={`inline-flex h-8 min-w-8 items-center justify-center rounded-full border px-2 text-xs font-semibold tabular-nums ${
        active
          ? "border-emerald-300 bg-emerald-100 text-emerald-800"
          : "border-zinc-200 bg-white text-zinc-700"
      }`}
    >
      {String(value).padStart(2, "0")}
    </span>
  );
}

function StatTile({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-md border border-zinc-200 bg-white px-4 py-3">
      <p className="text-[11px] font-semibold tracking-[0.16em] text-zinc-500">{label}</p>
      <p className="mt-2 text-lg font-semibold text-zinc-900">{value}</p>
    </div>
  );
}

function SidebarSection({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-5">
      <h3 className="text-sm font-semibold tracking-[0.08em] text-zinc-900">{title}</h3>
      <p className="mt-1 text-xs leading-5 text-zinc-500">{description}</p>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function RangeButton({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
        active
          ? "border-zinc-900 bg-zinc-900 text-white"
          : "border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50"
      }`}
    >
      {label}
    </button>
  );
}

function StrategyAction({
  active,
  children,
  onClick,
}: {
  active: boolean;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full rounded-md border px-3 py-3 text-left transition ${
        active
          ? "border-zinc-900 bg-zinc-900 text-white"
          : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 hover:bg-zinc-50"
      }`}
    >
      {children}
    </button>
  );
}

function getConsecutiveNumbers(numbers: number[]) {
  const sorted = [...numbers].sort((a, b) => a - b);
  const hits = new Set<number>();
  for (let index = 0; index < sorted.length - 1; index += 1) {
    if (sorted[index + 1] === sorted[index] + 1) {
      hits.add(sorted[index]);
      hits.add(sorted[index + 1]);
    }
  }
  return hits;
}

function getStrategyNumberClass(kind: StrategyKind) {
  switch (kind) {
    case "number":
      return "bg-amber-100 text-amber-900 animate-pulse";
    case "parity":
      return "bg-cyan-100 text-cyan-900 animate-pulse";
    case "range":
      return "bg-violet-100 text-violet-900 animate-pulse";
    case "repeated":
      return "bg-rose-100 text-rose-900 animate-pulse";
    case "consecutive":
      return "bg-emerald-100 text-emerald-900 animate-pulse";
    case "latest":
      return "bg-emerald-100 text-emerald-800 animate-pulse";
    default:
      return "";
  }
}

function resolveMatrixLayout(width: number): MatrixLayout {
  if (width >= 1560) {
    return { columnsToShow: 6, bodyFontSize: 10, headerFontSize: 9, numberFontSize: 13, rowHeight: 28 };
  }
  if (width >= 1360) {
    return { columnsToShow: 5, bodyFontSize: 10, headerFontSize: 9, numberFontSize: 13, rowHeight: 29 };
  }
  if (width >= 1120) {
    return { columnsToShow: 4, bodyFontSize: 11, headerFontSize: 10, numberFontSize: 14, rowHeight: 30 };
  }
  if (width >= 760) {
    return { columnsToShow: 3, bodyFontSize: 11, headerFontSize: 10, numberFontSize: 14, rowHeight: 31 };
  }
  return { columnsToShow: 2, bodyFontSize: 12, headerFontSize: 11, numberFontSize: 15, rowHeight: 32 };
}

function chunkDraws(draws: Lottery539Draw[], size: number) {
  const groups: Lottery539Draw[][] = [];
  for (let index = 0; index < draws.length; index += size) {
    groups.push(draws.slice(index, index + size));
  }
  return groups;
}

function ContinuousMatrix({
  groups,
  latestTerm,
  activeStrategy,
  repeatedNumbersById,
  consecutiveNumbersById,
  layout,
}: {
  groups: Lottery539Draw[][];
  latestTerm?: string;
  activeStrategy: ActiveStrategy | null;
  repeatedNumbersById: Map<number, Set<number>>;
  consecutiveNumbersById: Map<number, Set<number>>;
  layout: MatrixLayout;
}) {
  const maxRows = groups.reduce((highest, group) => Math.max(highest, group.length), 0);
  const groupWidthPercent = 100 / Math.max(groups.length, 1);
  const metaWidthPercent = `${groupWidthPercent * 0.1}%`;
  const numberWidthPercent = `${groupWidthPercent * 0.14}%`;

  return (
    <div className="overflow-hidden rounded-md border border-zinc-300 bg-white">
      <table
        className="w-full border-collapse text-center text-zinc-800"
        style={{ fontSize: `${layout.bodyFontSize}px`, tableLayout: "fixed" }}
      >
        <colgroup>
          {groups.map((_, groupIndex) => (
            <Fragment key={`colgroup-${groupIndex}`}>
              <col style={{ width: metaWidthPercent }} />
              <col style={{ width: metaWidthPercent }} />
              <col style={{ width: metaWidthPercent }} />
              {Array.from({ length: 5 }).map((__, colIndex) => (
                <col key={`number-col-${groupIndex}-${colIndex}`} style={{ width: numberWidthPercent }} />
              ))}
            </Fragment>
          ))}
        </colgroup>
        <thead>
          <tr
            className="bg-amber-300 font-semibold tracking-[0.1em] text-zinc-800"
            style={{ fontSize: `${layout.headerFontSize}px` }}
          >
            {groups.map((_, groupIndex) => (
              <Fragment key={`header-${groupIndex}`}>
                <th className="border border-zinc-300 px-1 py-1.5">月</th>
                <th className="border border-zinc-300 px-1 py-1.5">日</th>
                <th className="border border-zinc-300 px-1 py-1.5">週</th>
                <th className="border border-zinc-300 px-1 py-1.5" colSpan={5}>
                  今彩539順球
                </th>
              </Fragment>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: maxRows }).map((_, rowIndex) => (
            <tr key={`row-${rowIndex}`} className="bg-white">
              {groups.map((group, groupIndex) => {
                const draw = group[rowIndex];
                const previousDraw = rowIndex > 0 ? group[rowIndex - 1] : undefined;

                if (!draw) {
                  return (
                    <Fragment key={`empty-${groupIndex}-${rowIndex}`}>
                      {Array.from({ length: 8 }).map((__, cellIndex) => (
                        <td
                          key={`empty-cell-${groupIndex}-${rowIndex}-${cellIndex}`}
                          className="border border-zinc-200 bg-zinc-50 px-1 py-1"
                          style={{ height: layout.rowHeight }}
                        />
                      ))}
                    </Fragment>
                  );
                }

                const monthValue = String(Number(draw.draw_date.split("-")[1] ?? "0"));
                const showMonth =
                  rowIndex === 0 ||
                  !previousDraw ||
                  previousDraw.draw_date.slice(0, 7) !== draw.draw_date.slice(0, 7);
                const isLatest = draw.draw_term === latestTerm;
                const repeatedNumbers = repeatedNumbersById.get(draw.id) ?? new Set<number>();
                const consecutiveNumbers =
                  consecutiveNumbersById.get(draw.id) ?? new Set<number>();
                const hasRepeatedRow = repeatedNumbers.size > 0;
                const hasConsecutiveRow = consecutiveNumbers.size > 0;
                const strategyTargetsRow =
                  activeStrategy?.kind === "latest"
                    ? isLatest
                    : activeStrategy?.kind === "repeated"
                      ? hasRepeatedRow
                      : activeStrategy?.kind === "consecutive"
                        ? hasConsecutiveRow
                        : false;

                return (
                  <Fragment key={`group-${groupIndex}-${draw.id}`}>
                    <td
                      className={`border border-zinc-300 px-1 py-1 text-xs text-zinc-600 ${
                        strategyTargetsRow
                          ? "bg-zinc-100"
                          : isLatest
                            ? "bg-emerald-50"
                            : ""
                      }`}
                      style={{ height: layout.rowHeight }}
                    >
                      {showMonth ? monthValue : ""}
                    </td>
                    <td
                      className={`border border-zinc-300 px-1 py-1 text-xs font-semibold text-zinc-900 ${
                        strategyTargetsRow
                          ? "bg-zinc-100"
                          : isLatest
                            ? "bg-emerald-50"
                            : ""
                      }`}
                      style={{ height: layout.rowHeight }}
                    >
                      {String(Number(draw.draw_date.split("-")[2] ?? "0"))}
                    </td>
                    <td
                      className={`border border-zinc-300 px-1 py-1 text-xs text-zinc-500 ${
                        strategyTargetsRow
                          ? "bg-zinc-100"
                          : isLatest
                            ? "bg-emerald-50"
                            : ""
                      }`}
                      style={{ height: layout.rowHeight }}
                    >
                      {weekdayLabel(draw.draw_date)}
                    </td>
                    {draw.numbers.map((number) => {
                      const strategyMatch =
                        activeStrategy?.kind === "number"
                          ? number === activeStrategy.number
                          : activeStrategy?.kind === "parity"
                            ? activeStrategy.parity === "odd"
                              ? number % 2 === 1
                              : number % 2 === 0
                            : activeStrategy?.kind === "range"
                              ? number >= activeStrategy.min && number <= activeStrategy.max
                              : activeStrategy?.kind === "repeated"
                                ? repeatedNumbers.has(number)
                                : activeStrategy?.kind === "consecutive"
                                  ? consecutiveNumbers.has(number)
                                  : activeStrategy?.kind === "latest"
                                    ? isLatest
                                    : false;

                      return (
                        <td
                          key={`${draw.draw_term}-${number}`}
                          className={`border border-zinc-300 px-1 py-1 font-semibold tabular-nums transition ${
                            strategyMatch
                              ? getStrategyNumberClass(activeStrategy?.kind ?? "number")
                              : isLatest
                                ? "bg-emerald-50 text-emerald-700"
                                : "text-zinc-900"
                          }`}
                          style={{
                            height: layout.rowHeight,
                            fontSize: `${layout.numberFontSize}px`,
                          }}
                        >
                          {number}
                        </td>
                      );
                    })}
                  </Fragment>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function SportbotLottery539Tab({
  onSidebarContentChange,
}: {
  onSidebarContentChange?: (content: ReactNode | null) => void;
} = {}) {
  const PROXY_BASE = `${useServicePrefix("sportbot")}/api/admin`;
  const [rangeMode, setRangeMode] = useState<RangeMode>("1m");
  const [anchorMonth, setAnchorMonth] = useState(currentMonthValue);
  const [customStart, setCustomStart] = useState(startOfMonthValue);
  const [customEnd, setCustomEnd] = useState(todayValue);
  const [draws, setDraws] = useState<Lottery539Draw[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState("");
  const [matrixLayout, setMatrixLayout] = useState<MatrixLayout>({
    columnsToShow: 3,
    bodyFontSize: 11,
    headerFontSize: 10,
    numberFontSize: 14,
    rowHeight: 31,
  });
  const [activeStrategy, setActiveStrategy] = useState<ActiveStrategy | null>(null);
  const matrixViewportRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const node = matrixViewportRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;

    const syncLayout = (width: number) => {
      const next = resolveMatrixLayout(width);
      setMatrixLayout((current) =>
        current.columnsToShow === next.columnsToShow &&
        current.bodyFontSize === next.bodyFontSize &&
        current.headerFontSize === next.headerFontSize &&
        current.numberFontSize === next.numberFontSize &&
        current.rowHeight === next.rowHeight
          ? current
          : next,
      );
    };

    syncLayout(node.clientWidth);

    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? node.clientWidth;
      syncLayout(width);
    });

    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const requestOptions = useMemo<Lottery539Options>(() => {
    if (rangeMode === "custom") {
      return { startDate: customStart, endDate: customEnd };
    }

    const monthsMap: Record<Exclude<RangeMode, "custom">, 1 | 3 | 6> = {
      "1m": 1,
      "3m": 3,
      "6m": 6,
    };

    return { month: anchorMonth, months: monthsMap[rangeMode] };
  }, [anchorMonth, customEnd, customStart, rangeMode]);

  const loadDraws = async () => {
    setLoading(true);
    setError("");
    try {
      const result = await apiFetch<Lottery539Response>(
        `${PROXY_BASE}/lottery/539${buildLottery539Query(requestOptions)}`,
      );
      setDraws(result.draws);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "讀取 539 資料失敗");
      setDraws([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (rangeMode === "custom" && (!customStart || !customEnd)) return;
    void loadDraws();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestOptions, rangeMode, customStart, customEnd]);

  const handleSync = async () => {
    setSyncing(true);
    setError("");
    try {
      const result = await apiFetch<Lottery539Response>(`${PROXY_BASE}/lottery/539/sync`, {
        method: "POST",
        body: {
          ...(requestOptions.month ? { month: requestOptions.month } : {}),
          ...(requestOptions.months ? { months: requestOptions.months } : {}),
          ...(requestOptions.startDate ? { start_date: requestOptions.startDate } : {}),
          ...(requestOptions.endDate ? { end_date: requestOptions.endDate } : {}),
        },
      });
      setDraws(result.draws);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "同步 539 資料失敗");
    } finally {
      setSyncing(false);
    }
  };

  const metrics = useMemo(() => {
    const latestDraw = draws[0] ?? null;
    const numberCount = new Map<number, number>();

    for (const draw of draws) {
      for (const number of draw.numbers) {
        numberCount.set(number, (numberCount.get(number) ?? 0) + 1);
      }
    }

    const hotNumbers = Array.from(numberCount.entries())
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, 8)
      .map(([number, count]) => ({ number, count }));

    const coldNumbers = Array.from(numberCount.entries())
      .sort((a, b) => a[1] - b[1] || a[0] - b[0])
      .slice(0, 8)
      .map(([number, count]) => ({ number, count }));

    const averageSum = draws.length
      ? Math.round(
          draws.reduce(
            (total, draw) => total + draw.numbers.reduce((sum, number) => sum + number, 0),
            0,
          ) / draws.length,
        )
      : 0;

    const rangeLabel =
      rangeMode === "custom"
        ? `${customStart} 至 ${customEnd}`
        : `${anchorMonth} 回看 ${
            rangeMode === "1m" ? "1 個月" : rangeMode === "3m" ? "3 個月" : "6 個月"
          }`;

    const latestOddCount = latestDraw
      ? latestDraw.numbers.filter((number) => number % 2 === 1).length
      : 0;
    const latestEvenCount = latestDraw ? 5 - latestOddCount : 0;

    const zoneBuckets = [
      { label: "01-10", count: 0 },
      { label: "11-20", count: 0 },
      { label: "21-30", count: 0 },
      { label: "31-39", count: 0 },
    ];

    for (const draw of draws) {
      for (const number of draw.numbers) {
        if (number <= 10) zoneBuckets[0].count += 1;
        else if (number <= 20) zoneBuckets[1].count += 1;
        else if (number <= 30) zoneBuckets[2].count += 1;
        else zoneBuckets[3].count += 1;
      }
    }

    let repeatedCount = 0;
    let consecutiveCount = 0;
    for (let index = 0; index < draws.length - 1; index += 1) {
      const current = draws[index];
      const next = draws[index + 1];
      const currentSet = new Set(current.numbers);
      const repeated = next.numbers.filter((number) => currentSet.has(number)).length;
      if (repeated > 0) repeatedCount += 1;

      const sorted = [...current.numbers].sort((a, b) => a - b);
      const hasConsecutive = sorted.some(
        (number, numberIndex) => sorted[numberIndex + 1] === number + 1,
      );
      if (hasConsecutive) consecutiveCount += 1;
    }

    return {
      latestDraw,
      hotNumbers,
      coldNumbers,
      averageSum,
      rangeLabel,
      latestOddCount,
      latestEvenCount,
      zoneBuckets,
      repeatedCount,
      consecutiveCount,
    };
  }, [anchorMonth, customEnd, customStart, draws, rangeMode]);

  const orderedDraws = useMemo(() => {
    return [...draws].sort(
      (a, b) =>
        a.draw_date.localeCompare(b.draw_date) || a.draw_term.localeCompare(b.draw_term),
    );
  }, [draws]);

  const drawGroups = useMemo(
    () =>
      chunkDraws(
        orderedDraws,
        Math.max(1, Math.ceil(orderedDraws.length / matrixLayout.columnsToShow)),
      ),
    [matrixLayout.columnsToShow, orderedDraws],
  );

  const repeatedNumbersById = useMemo(() => {
    const map = new Map<number, Set<number>>();
    for (let index = 1; index < orderedDraws.length; index += 1) {
      const previous = orderedDraws[index - 1];
      const current = orderedDraws[index];
      const previousSet = new Set(previous.numbers);
      const repeatedNumbers = current.numbers.filter((number) => previousSet.has(number));
      if (repeatedNumbers.length > 0) {
        map.set(current.id, new Set(repeatedNumbers));
        map.set(previous.id, new Set(repeatedNumbers));
      }
    }
    return map;
  }, [orderedDraws]);

  const consecutiveNumbersById = useMemo(() => {
    const map = new Map<number, Set<number>>();
    for (const draw of orderedDraws) {
      const consecutiveNumbers = getConsecutiveNumbers(draw.numbers);
      if (consecutiveNumbers.size > 0) {
        map.set(draw.id, consecutiveNumbers);
      }
    }
    return map;
  }, [orderedDraws]);

  const toggleStrategy = (strategy: ActiveStrategy) => {
    setActiveStrategy((current) => (current?.key === strategy.key ? null : strategy));
  };

  const sidebarContent = useMemo(
    () => (
      <>
        <SidebarSection
          title="冷熱號"
          description="依目前期間內的出現次數，快速辨識熱號與冷號。"
        >
          <div className="space-y-4">
            <div>
              <div className="mb-2 text-[11px] font-semibold tracking-[0.16em] text-zinc-500">
                熱號
              </div>
              <div className="flex flex-wrap gap-2">
                {metrics.hotNumbers.map(({ number, count }) => (
                  <button
                    type="button"
                    key={`hot-${number}`}
                    onClick={() =>
                      toggleStrategy({
                        key: `number-${number}`,
                        kind: "number",
                        label: `熱號 ${String(number).padStart(2, "0")}`,
                        number,
                      })
                    }
                    className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                      activeStrategy?.key === `number-${number}`
                        ? "border-amber-500 bg-amber-500 text-white"
                        : "border-amber-200 bg-amber-50 text-amber-800 hover:border-amber-300"
                    }`}
                  >
                    <span className="font-semibold">{String(number).padStart(2, "0")}</span>
                    <span
                      className={
                        activeStrategy?.key === `number-${number}` ? "text-white/80" : "text-amber-600"
                      }
                    >
                      × {count}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-2 text-[11px] font-semibold tracking-[0.16em] text-zinc-500">
                冷號
              </div>
              <div className="flex flex-wrap gap-2">
                {metrics.coldNumbers.map(({ number, count }) => (
                  <button
                    type="button"
                    key={`cold-${number}`}
                    onClick={() =>
                      toggleStrategy({
                        key: `number-${number}`,
                        kind: "number",
                        label: `冷號 ${String(number).padStart(2, "0")}`,
                        number,
                      })
                    }
                    className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                      activeStrategy?.key === `number-${number}`
                        ? "border-sky-500 bg-sky-500 text-white"
                        : "border-sky-200 bg-sky-50 text-sky-800 hover:border-sky-300"
                    }`}
                  >
                    <span className="font-semibold">{String(number).padStart(2, "0")}</span>
                    <span
                      className={
                        activeStrategy?.key === `number-${number}` ? "text-white/80" : "text-sky-600"
                      }
                    >
                      × {count}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </SidebarSection>

        <SidebarSection
          title="奇偶比"
          description="先看最新一期的奇偶拆分，後續可再延伸成期間分布。"
        >
          <div className="grid grid-cols-2 gap-3">
            <StrategyAction
              active={activeStrategy?.key === "parity-odd"}
              onClick={() =>
                toggleStrategy({
                  key: "parity-odd",
                  kind: "parity",
                  label: "奇數",
                  parity: "odd",
                })
              }
            >
              <div className="text-[11px] font-semibold tracking-[0.16em] text-zinc-500">
                奇數
              </div>
              <div className="mt-2 text-2xl font-semibold text-zinc-900">
                {metrics.latestOddCount}
              </div>
            </StrategyAction>
            <StrategyAction
              active={activeStrategy?.key === "parity-even"}
              onClick={() =>
                toggleStrategy({
                  key: "parity-even",
                  kind: "parity",
                  label: "偶數",
                  parity: "even",
                })
              }
            >
              <div className="text-[11px] font-semibold tracking-[0.16em] text-zinc-500">
                偶數
              </div>
              <div className="mt-2 text-2xl font-semibold text-zinc-900">
                {metrics.latestEvenCount}
              </div>
            </StrategyAction>
          </div>
        </SidebarSection>
      </>
    ),
    [
      metrics.coldNumbers,
      metrics.hotNumbers,
      metrics.latestEvenCount,
      metrics.latestOddCount,
      activeStrategy,
    ],
  );

  useEffect(() => {
    onSidebarContentChange?.(sidebarContent);
    return () => onSidebarContentChange?.(null);
  }, [onSidebarContentChange, sidebarContent]);

  return (
    <div className="space-y-4 xl:flex xl:h-full xl:min-h-0 xl:flex-col">
      <div className="xl:min-h-0 xl:flex-1">
        <div className="xl:h-full xl:min-h-0 xl:w-full">
          <div className="grid gap-4 xl:h-full xl:min-h-0 xl:grid-cols-[minmax(0,1fr)_280px]">
            <div className="space-y-4 xl:flex xl:min-h-0 xl:flex-col">
              <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
                <div className="flex flex-col gap-4 border-b border-zinc-200 bg-white px-5 py-4">
                  <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-semibold tracking-[0.18em] text-emerald-700">
                        <IconSparkles size={12} />
                        <span>彩球 539</span>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-3">
                        <h2 className="text-xl font-semibold text-zinc-900">
                          今彩 539 策略面板
                        </h2>
                        <div className="inline-flex items-center gap-2 rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-xs text-zinc-500">
                          <IconCalendar size={13} />
                          <span>{metrics.rangeLabel}</span>
                        </div>
                        {activeStrategy ? (
                          <button
                            type="button"
                            onClick={() => setActiveStrategy(null)}
                            className="inline-flex items-center gap-2 rounded-full bg-zinc-900 px-3 py-1 text-xs font-medium text-white transition hover:bg-zinc-800"
                          >
                            <span>高亮中：{activeStrategy.label}</span>
                            <span className="text-white/70">清除</span>
                          </button>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <RangeButton active={rangeMode === "1m"} label="1 個月" onClick={() => setRangeMode("1m")} />
                      <RangeButton active={rangeMode === "3m"} label="3 個月" onClick={() => setRangeMode("3m")} />
                      <RangeButton active={rangeMode === "6m"} label="6 個月" onClick={() => setRangeMode("6m")} />
                      <RangeButton active={rangeMode === "custom"} label="自訂期間" onClick={() => setRangeMode("custom")} />
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between">
                    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                      {rangeMode === "custom" ? (
                        <>
                          <input
                            type="date"
                            className={`${INPUT_CLASS} h-10 min-w-[160px]`}
                            value={customStart}
                            onChange={(event) => setCustomStart(event.target.value)}
                          />
                          <input
                            type="date"
                            className={`${INPUT_CLASS} h-10 min-w-[160px]`}
                            value={customEnd}
                            onChange={(event) => setCustomEnd(event.target.value)}
                          />
                        </>
                      ) : (
                        <input
                          type="month"
                          className={`${INPUT_CLASS} h-10 min-w-[170px]`}
                          value={anchorMonth}
                          onChange={(event) => setAnchorMonth(event.target.value)}
                        />
                      )}
                    </div>

                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <button
                        type="button"
                        className={`${BTN_SECONDARY} gap-2`}
                        onClick={() => void loadDraws()}
                        disabled={loading || syncing}
                      >
                        {loading ? (
                          <IconLoader className="animate-spin" size={15} />
                        ) : (
                          <IconRefresh size={15} />
                        )}
                        <span>刷新</span>
                      </button>
                      <button
                        type="button"
                        className={`${BTN_PRIMARY} gap-2`}
                        onClick={() => void handleSync()}
                        disabled={syncing}
                      >
                        {syncing ? (
                          <IconLoader className="animate-spin" size={15} />
                        ) : (
                          <IconSparkles size={15} />
                        )}
                        <span>{syncing ? "同步中" : "同步 539"}</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid gap-3 px-5 py-4 md:grid-cols-2 xl:grid-cols-4">
                  <StatTile label="期間筆數" value={draws.length} />
                  <StatTile
                    label="最新日期"
                    value={metrics.latestDraw ? formatDrawDate(metrics.latestDraw.draw_date) : "--"}
                  />
                  <StatTile label="平均和值" value={draws.length ? metrics.averageSum : "--"} />
                  <StatTile label="矩陣欄位" value={drawGroups.length} />
                </div>
              </section>

              {error ? (
                <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                  {error}
                </div>
              ) : null}

              {loading ? (
                <div className="flex min-h-[240px] items-center justify-center gap-3 rounded-lg border border-zinc-200 bg-white px-6 py-10 text-sm text-zinc-500 xl:min-h-0 xl:flex-1">
                  <IconLoader className="animate-spin" size={18} />
                  <span>正在讀取 539 開獎資料...</span>
                </div>
              ) : draws.length === 0 ? (
                <div className="flex min-h-[240px] items-center justify-center rounded-lg border border-zinc-200 bg-white px-6 py-10 text-center xl:min-h-0 xl:flex-1">
                  <div>
                    <p className="text-lg font-semibold text-zinc-900">目前沒有 539 開獎資料</p>
                    <p className="mt-2 text-sm text-zinc-500">
                      先切換期間或執行同步，就會把台彩資料寫進資料庫。
                    </p>
                  </div>
                </div>
              ) : (
                <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white xl:flex xl:min-h-0 xl:flex-1 xl:flex-col">
                  <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4">
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-900">開獎矩陣</h3>
                      <p className="mt-1 text-xs text-zinc-500">
                        整段期間合成一張連續矩陣表，月份只在換月時出現，最新資料固定在最右側。
                      </p>
                    </div>
                  </div>

                  <div className="overflow-auto px-5 py-4 pb-24 pr-3 xl:min-h-0 xl:flex-1">
                    <div ref={matrixViewportRef} className="min-w-0 pr-4">
                      <ContinuousMatrix
                        groups={drawGroups}
                        latestTerm={metrics.latestDraw?.draw_term}
                        activeStrategy={activeStrategy}
                        repeatedNumbersById={repeatedNumbersById}
                        consecutiveNumbersById={consecutiveNumbersById}
                        layout={matrixLayout}
                      />
                    </div>
                  </div>
                </section>
              )}
            </div>

            <aside className="space-y-4 xl:h-full xl:min-h-0 xl:overflow-y-auto xl:pl-1">
              <SidebarSection
                title="最新一期"
                description="點擊後可直接高亮最新一期整列球號。"
              >
                {metrics.latestDraw ? (
                  <StrategyAction
                    active={activeStrategy?.key === "latest"}
                    onClick={() =>
                      toggleStrategy({
                        key: "latest",
                        kind: "latest",
                        label: "最新一期",
                      })
                    }
                  >
                    <div className="rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-xs text-zinc-500">
                      {formatDrawDate(metrics.latestDraw.draw_date)}
                    </div>
                    <div className="mt-4 flex flex-wrap gap-2">
                      {metrics.latestDraw.numbers.map((number) => (
                        <NumberBall key={`latest-${number}`} value={number} active />
                      ))}
                    </div>
                  </StrategyAction>
                ) : (
                  <p className="text-sm text-zinc-500">尚無開獎資料</p>
                )}
              </SidebarSection>

              <SidebarSection
                title="區間分布"
                description="以 01-10、11-20、21-30、31-39 觀察期間落點。"
              >
                <div className="space-y-3">
                  {metrics.zoneBuckets.map((bucket) => (
                    <button
                      type="button"
                      key={bucket.label}
                      onClick={() => {
                        const [min, max] =
                          bucket.label === "31-39"
                            ? [31, 39]
                            : bucket.label.split("-").map(Number);
                        toggleStrategy({
                          key: `range-${bucket.label}`,
                          kind: "range",
                          label: `區間 ${bucket.label}`,
                          min,
                          max,
                        });
                      }}
                      className={`w-full rounded-md border px-3 py-3 text-left transition ${
                        activeStrategy?.key === `range-${bucket.label}`
                          ? "border-zinc-900 bg-zinc-900 text-white"
                          : "border-zinc-200 bg-white hover:border-zinc-300 hover:bg-zinc-50"
                      }`}
                    >
                      <div
                        className={`mb-2 flex items-center justify-between text-xs ${
                          activeStrategy?.key === `range-${bucket.label}`
                            ? "text-white/80"
                            : "text-zinc-500"
                        }`}
                      >
                        <span>{bucket.label}</span>
                        <span>{bucket.count}</span>
                      </div>
                      <div
                        className={`h-2 rounded-full ${
                          activeStrategy?.key === `range-${bucket.label}`
                            ? "bg-white/20"
                            : "bg-zinc-100"
                        }`}
                      >
                        <div
                          className={`h-2 rounded-full ${
                            activeStrategy?.key === `range-${bucket.label}`
                              ? "bg-white"
                              : "bg-zinc-700"
                          }`}
                          style={{
                            width: `${Math.max(
                              6,
                              draws.length ? (bucket.count / (draws.length * 5)) * 100 : 0,
                            )}%`,
                          }}
                        />
                      </div>
                    </button>
                  ))}
                </div>
              </SidebarSection>

              <SidebarSection
                title="重號 / 連號觀察"
                description="統計期間內相鄰兩期的重號，以及單期是否出現連號。"
              >
                <div className="grid gap-3">
                  <StrategyAction
                    active={activeStrategy?.key === "repeated"}
                    onClick={() =>
                      toggleStrategy({
                        key: "repeated",
                        kind: "repeated",
                        label: "重號",
                      })
                    }
                  >
                    <div className="text-[11px] font-semibold tracking-[0.16em] text-zinc-500">
                      重號出現期數
                    </div>
                    <div className="mt-2 text-2xl font-semibold text-zinc-900">
                      {metrics.repeatedCount}
                    </div>
                  </StrategyAction>
                  <StrategyAction
                    active={activeStrategy?.key === "consecutive"}
                    onClick={() =>
                      toggleStrategy({
                        key: "consecutive",
                        kind: "consecutive",
                        label: "連號",
                      })
                    }
                  >
                    <div className="text-[11px] font-semibold tracking-[0.16em] text-zinc-500">
                      連號出現期數
                    </div>
                    <div className="mt-2 text-2xl font-semibold text-zinc-900">
                      {metrics.consecutiveCount}
                    </div>
                  </StrategyAction>
                </div>
              </SidebarSection>
            </aside>
          </div>
        </div>
      </div>
    </div>
  );
}
