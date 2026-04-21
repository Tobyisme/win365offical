"use client";

// Ported from sportbot RecommendationRecordsTab.tsx. Read-only list of
// historical picks grouped by date/game, scored against odds-result sides.
// All fetches go through the win369 admin proxy:
//   GET /api/agent/services/sportbot/api/admin/recommendations?...
// The upstream's "all sports" mode fans out one request per sport in
// parallel, same as the original.

import { useEffect, useMemo, useState } from "react";
import { apiFetch, ApiError } from "@/app/lib/api";
import { useServicePrefix } from "@/app/lib/service-prefix";

// --- Types / constants (inlined from upstream lib/api.ts) ---
type SportKey =
  | "nba"
  | "kbl"
  | "cba"
  | "b1"
  | "mlb"
  | "npb"
  | "cpbl"
  | "kbo"
  | "soccer";
type SportFilter = SportKey | "all";

const SPORT_LABELS: Record<SportKey, string> = {
  nba: "NBA",
  kbl: "韓籃",
  cba: "中籃",
  b1: "日籃",
  mlb: "MLB",
  npb: "日棒",
  cpbl: "中職",
  kbo: "韓棒",
  soccer: "足球",
};

const SPORT_FILTER_LABELS: Record<SportFilter, string> = {
  all: "全部",
  ...SPORT_LABELS,
};

const SPORT_OPTIONS: SportKey[] = [
  "nba",
  "kbl",
  "cba",
  "b1",
  "mlb",
  "npb",
  "cpbl",
  "kbo",
  "soccer",
];
const SPORT_FILTER_OPTIONS: SportFilter[] = ["all", ...SPORT_OPTIONS];

interface GameOdds {
  id: number;
  sport: SportKey;
  league: string;
  alliance_id: number;
  game_date: string;
  game_seq: string;
  game_id: string;
  game_status?: string;
  away_score?: number | null;
  home_score?: number | null;
  tw_handicap_result_side?: "away" | "home" | null;
  tw_moneyline_result_side?: "away" | "home" | "draw" | null;
  tw_total_result_side?: "away" | "home" | null;
  game_time: string;
  away_team: string;
  home_team: string;
  intl_handicap_side: string;
  intl_handicap_win: string;
  intl_handicap_pct: string;
  intl_total: string;
  tw_handicap_side: string;
  tw_handicap_spread: string;
  tw_handicap_odds: string;
  tw_moneyline_away: string;
  tw_moneyline_home: string;
  tw_moneyline_draw?: string;
  tw_total_side: string;
  tw_total_line: string;
  tw_total_odds: string;
}

interface Recommendation {
  id: number;
  game_odds_id: number;
  game_date: string;
  pick: string;
  pick_type: string;
  pick_result_side?: "away" | "home" | "draw" | null;
  analysis: string;
  is_published: boolean;
  game_odds?: GameOdds;
}

type PickType = "handicap" | "total" | "moneyline";
type PickSide = "away" | "home" | "draw" | "over" | "under";
type TeamRowKey = "away" | "home" | "draw";
type RecommendationResultStatus = "win" | "lose" | "pending" | "unknown";

interface OddsPick {
  label: string;
  value: string;
  pick_type: PickType;
  side: PickSide;
  resultSide: TeamRowKey;
  matchValues?: string[];
}

interface MarketCell {
  text: string;
  pick?: OddsPick;
}

interface BoardRow {
  key: TeamRowKey;
  team: string;
  twHandicap?: MarketCell;
  twMoneyline?: MarketCell;
  twTotal?: MarketCell;
}

const PICK_TYPE_LABEL: Record<PickType, string> = {
  handicap: "讓分",
  total: "大小分",
  moneyline: "不讓分",
};

const PICK_TYPE_ORDER: Record<PickType, number> = {
  handicap: 0,
  moneyline: 1,
  total: 2,
};

// --- Inline icon ---
function IconRefresh({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 0 1 15.5-6.36L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-15.5 6.36L3 16" />
      <path d="M3 21v-5h5" />
    </svg>
  );
}

// --- Inline Badge & Toast ---
type BadgeVariant = "green" | "red" | "yellow" | "blue" | "slate";
function Badge({ variant, children }: { variant: BadgeVariant; children: React.ReactNode }) {
  const map: Record<BadgeVariant, string> = {
    green: "border border-emerald-200 bg-emerald-50 text-emerald-700",
    red: "border border-rose-200 bg-rose-50 text-rose-700",
    yellow: "border border-amber-200 bg-amber-50 text-amber-700",
    blue: "border border-sky-200 bg-sky-50 text-sky-700",
    slate: "border border-zinc-200 bg-zinc-100 text-zinc-700",
  };
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${map[variant]}`}>{children}</span>
  );
}

function Toast({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div className="fixed bottom-5 right-5 z-50 rounded-md border border-rose-200 bg-white px-4 py-3 text-sm font-medium text-rose-700 shadow-lg">
      {message}
    </div>
  );
}

const INPUT_CLASS =
  "h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent";
const BTN_SECONDARY =
  "inline-flex items-center h-9 px-3 rounded-md border border-zinc-300 bg-white text-zinc-700 text-sm font-medium hover:bg-zinc-50 disabled:opacity-50";

// --- Date helpers ---
function toDateInputValue(baseDate: Date): string {
  const year = baseDate.getFullYear();
  const month = `${baseDate.getMonth() + 1}`.padStart(2, "0");
  const day = `${baseDate.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getOffsetDateValue(offsetDays: number): string {
  const baseDate = new Date();
  baseDate.setDate(baseDate.getDate() + offsetDays);
  return toDateInputValue(baseDate);
}

// --- Cell / text normalizers (verbatim from upstream) ---
function normalizeCellText(value: string): string {
  return value.replace(/\s*,\s*/g, " ").replace(/\s+/g, " ").trim();
}

function normalizeSpread(spread: string): string {
  const trimmed = spread.trim();
  if (!trimmed) return "";

  const parsed = Number.parseFloat(trimmed);
  if (Number.isNaN(parsed)) return trimmed;
  if (trimmed.startsWith("+") || trimmed.startsWith("-")) return trimmed;
  return parsed > 0 ? `+${parsed}` : `${parsed}`;
}

function invertSpread(spread: string): string {
  const parsed = Number.parseFloat(spread);
  if (Number.isNaN(parsed)) return spread.trim();
  const flipped = -parsed;
  return flipped > 0 ? `+${flipped}` : `${flipped}`;
}

function oppositeLabel(label: string, kind: "team" | "total"): string {
  if (kind === "team") return label === "主" ? "客" : "主";
  return label === "小" ? "大" : "小";
}

function matchesRecommendationPickText(value: string, pick: OddsPick): boolean {
  const normalizedValue = normalizeCellText(value);
  const candidates = [pick.value, pick.label, ...(pick.matchValues ?? [])]
    .filter(Boolean)
    .map((candidate) => normalizeCellText(candidate));

  return candidates.some(
    (candidate) =>
      candidate === normalizedValue ||
      normalizedValue.includes(candidate) ||
      candidate.includes(normalizedValue),
  );
}

function buildBoardRows(game: GameOdds): BoardRow[] {
  const awayRow: BoardRow = { key: "away", team: game.away_team };
  const homeRow: BoardRow = { key: "home", team: game.home_team };
  const drawRow: BoardRow = { key: "draw", team: "和局" };

  if (game.tw_handicap_spread) {
    const awaySideLabel = game.tw_handicap_side || "客";
    const homeSideLabel = oppositeLabel(awaySideLabel, "team");
    const awaySpread = normalizeSpread(game.tw_handicap_spread);
    const homeSpread = invertSpread(game.tw_handicap_spread);

    awayRow.twHandicap = {
      text: normalizeCellText(`${awaySideLabel} ${awaySpread}`),
      pick: {
        label: `${awaySideLabel} ${awaySpread}`,
        value: `${game.away_team} ${awaySpread}`,
        pick_type: "handicap",
        side: "away",
        resultSide: "away",
      },
    };
    homeRow.twHandicap = {
      text: normalizeCellText(`${homeSideLabel} ${homeSpread}`),
      pick: {
        label: `${homeSideLabel} ${homeSpread}`,
        value: `${game.home_team} ${homeSpread}`,
        pick_type: "handicap",
        side: "home",
        resultSide: "home",
      },
    };
  }

  if (game.tw_moneyline_away || game.tw_moneyline_result_side === "away") {
    awayRow.twMoneyline = {
      text: normalizeCellText(
        game.tw_moneyline_away
          ? `${game.away_team} ${game.tw_moneyline_away}`
          : `${game.away_team} 勝`,
      ),
      pick: {
        label: normalizeCellText(game.tw_moneyline_away),
        value: `${game.away_team} 勝`,
        pick_type: "moneyline",
        side: "away",
        resultSide: "away",
      },
    };
  }

  if (game.tw_moneyline_home || game.tw_moneyline_result_side === "home") {
    homeRow.twMoneyline = {
      text: normalizeCellText(
        game.tw_moneyline_home
          ? `${game.home_team} ${game.tw_moneyline_home}`
          : `${game.home_team} 勝`,
      ),
      pick: {
        label: normalizeCellText(game.tw_moneyline_home),
        value: `${game.home_team} 勝`,
        pick_type: "moneyline",
        side: "home",
        resultSide: "home",
      },
    };
  }

  if (game.tw_moneyline_draw || game.tw_moneyline_result_side === "draw") {
    drawRow.twMoneyline = {
      text: normalizeCellText(
        game.tw_moneyline_draw ? `和 ${game.tw_moneyline_draw}` : "和局",
      ),
      pick: {
        label: normalizeCellText(
          game.tw_moneyline_draw ? `和 ${game.tw_moneyline_draw}` : "和",
        ),
        value: "和",
        matchValues: ["和", "和局"],
        pick_type: "moneyline",
        side: "draw",
        resultSide: "draw",
      },
    };
  }

  if (game.tw_total_line) {
    const awayTotalLabel = game.tw_total_side || "大";
    const homeTotalLabel = oppositeLabel(awayTotalLabel, "total");
    const awayTotalSide: PickSide = awayTotalLabel === "小" ? "under" : "over";
    const homeTotalSide: PickSide = awayTotalSide === "over" ? "under" : "over";

    awayRow.twTotal = {
      text: normalizeCellText(`${game.away_team} ${awayTotalLabel} ${game.tw_total_line}`),
      pick: {
        label: `${awayTotalLabel} ${game.tw_total_line}`,
        value: `${game.away_team} ${awayTotalLabel} ${game.tw_total_line}`,
        matchValues: [
          `${game.away_team} ${awayTotalLabel} ${game.tw_total_line}`,
          `${awayTotalLabel} ${game.tw_total_line}`,
        ],
        pick_type: "total",
        side: awayTotalSide,
        resultSide: "away",
      },
    };
    homeRow.twTotal = {
      text: normalizeCellText(`${game.home_team} ${homeTotalLabel} ${game.tw_total_line}`),
      pick: {
        label: `${homeTotalLabel} ${game.tw_total_line}`,
        value: `${game.home_team} ${homeTotalLabel} ${game.tw_total_line}`,
        matchValues: [
          `${game.home_team} ${homeTotalLabel} ${game.tw_total_line}`,
          `${homeTotalLabel} ${game.tw_total_line}`,
        ],
        pick_type: "total",
        side: homeTotalSide,
        resultSide: "home",
      },
    };
  }

  return game.sport === "soccer" ? [awayRow, homeRow, drawRow] : [awayRow, homeRow];
}

function inferRecommendationResultSide(
  rec: Recommendation,
  game: GameOdds,
): TeamRowKey | null {
  if (
    rec.pick_result_side === "away" ||
    rec.pick_result_side === "home" ||
    rec.pick_result_side === "draw"
  ) {
    return rec.pick_result_side;
  }

  const normalizedPick = normalizeCellText(rec.pick);
  if (!normalizedPick) return null;

  if (game.away_team && normalizedPick.includes(normalizeCellText(game.away_team))) {
    return "away";
  }
  if (game.home_team && normalizedPick.includes(normalizeCellText(game.home_team))) {
    return "home";
  }

  if (rec.pick_type === "handicap" || rec.pick_type === "moneyline") {
    if (normalizedPick.includes("客")) return "away";
    if (normalizedPick.includes("主")) return "home";
  }

  if (
    rec.pick_type === "moneyline" &&
    (normalizedPick === "和" || normalizedPick.includes("和局"))
  ) {
    return "draw";
  }

  if (rec.pick_type === "total") {
    const awayLabel = game.tw_total_side || "大";
    const homeLabel = oppositeLabel(awayLabel, "total");
    const hasAwayLabel = normalizedPick.includes(awayLabel);
    const hasHomeLabel = normalizedPick.includes(homeLabel);

    if (hasAwayLabel && !hasHomeLabel) return "away";
    if (hasHomeLabel && !hasAwayLabel) return "home";
  }

  if (rec.pick_type === "handicap") {
    const awayLabel = game.tw_handicap_side || "客";
    const homeLabel = oppositeLabel(awayLabel, "team");
    const hasAwayLabel = normalizedPick.includes(awayLabel);
    const hasHomeLabel = normalizedPick.includes(homeLabel);

    if (hasAwayLabel && !hasHomeLabel) return "away";
    if (hasHomeLabel && !hasAwayLabel) return "home";
  }

  return null;
}

function resolveRecommendationResult(
  rec: Recommendation,
  game: GameOdds,
): RecommendationResultStatus {
  if (game.game_status !== "final") {
    return "pending";
  }

  const resultField =
    rec.pick_type === "handicap"
      ? game.tw_handicap_result_side
      : rec.pick_type === "moneyline"
        ? game.tw_moneyline_result_side
        : game.tw_total_result_side;

  if (!resultField) return "unknown";

  const inferredSide = inferRecommendationResultSide(rec, game);
  if (inferredSide) {
    return inferredSide === resultField ? "win" : "lose";
  }

  const boardRows = buildBoardRows(game);

  const matchEntry =
    rec.pick_type === "handicap"
      ? boardRows
          .map((row) => ({ rowKey: row.key, cell: row.twHandicap }))
          .find(
            (entry) =>
              entry.cell?.pick && matchesRecommendationPickText(rec.pick, entry.cell.pick),
          )
      : rec.pick_type === "moneyline"
        ? boardRows
            .map((row) => ({ rowKey: row.key, cell: row.twMoneyline }))
            .find(
              (entry) =>
                entry.cell?.pick && matchesRecommendationPickText(rec.pick, entry.cell.pick),
            )
        : boardRows
            .map((row) => ({ rowKey: row.key, cell: row.twTotal }))
            .find(
              (entry) =>
                entry.cell?.pick && matchesRecommendationPickText(rec.pick, entry.cell.pick),
            );

  if (!matchEntry) return "unknown";
  return matchEntry.rowKey === resultField ? "win" : "lose";
}

function RecommendationResultBadge({ status }: { status: RecommendationResultStatus }) {
  if (status === "win") return <Badge variant="green">過盤</Badge>;
  if (status === "lose") return <Badge variant="red">未過</Badge>;
  if (status === "pending") return <Badge variant="yellow">未完賽</Badge>;
  return <Badge variant="slate">待確認</Badge>;
}

function RecommendationHistoryCard({
  game,
  recs,
}: {
  game: GameOdds;
  recs: Recommendation[];
}) {
  const hasScore =
    game.away_score !== null &&
    game.away_score !== undefined &&
    game.home_score !== null &&
    game.home_score !== undefined;
  const sportLabel = SPORT_LABELS[game.sport];
  const leagueLabel = game.league?.trim() || sportLabel;
  const orderedRecs = [...recs].sort(
    (left, right) =>
      (PICK_TYPE_ORDER[left.pick_type as PickType] ?? 99) -
      (PICK_TYPE_ORDER[right.pick_type as PickType] ?? 99),
  );
  const summary = orderedRecs.reduce(
    (acc, rec) => {
      const status = resolveRecommendationResult(rec, game);
      if (status === "win") acc.win += 1;
      if (status === "lose") acc.lose += 1;
      if (status === "pending") acc.pending += 1;
      if (status === "unknown") acc.unknown += 1;
      return acc;
    },
    { win: 0, lose: 0, pending: 0, unknown: 0 },
  );
  const cardTone =
    summary.lose > 0
      ? "border-rose-300 bg-rose-50"
      : summary.win > 0 && summary.pending === 0 && summary.unknown === 0
        ? "border-emerald-300 bg-emerald-50"
        : summary.pending > 0
          ? "border-amber-300 bg-amber-50"
          : "border-zinc-200 bg-zinc-50";

  return (
    <article className={`overflow-hidden rounded-lg border ${cardTone}`}>
      <div className="border-b border-zinc-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="blue">{sportLabel}</Badge>
          {leagueLabel !== sportLabel ? <Badge variant="slate">{leagueLabel}</Badge> : null}
          <Badge variant="slate">{game.game_time}</Badge>
          {game.game_status === "final" ? (
            <Badge variant="red">完賽</Badge>
          ) : (
            <Badge variant="yellow">未完賽</Badge>
          )}
        </div>

        <div className="mt-2 flex items-center gap-3">
          <div className="flex min-w-0 items-center gap-2.5 text-base font-semibold text-zinc-900">
            <span className="truncate">{game.away_team}</span>
            {hasScore ? (
              <span className="shrink-0 rounded-md bg-zinc-900 px-2.5 py-0.5 text-sm font-bold tabular-nums text-white">
                {game.away_score} : {game.home_score}
              </span>
            ) : (
              <span className="text-zinc-400">@</span>
            )}
            <span className="truncate">{game.home_team}</span>
          </div>
        </div>

        <div className="mt-2 flex flex-wrap gap-1.5 text-xs text-zinc-500">
          <span>{orderedRecs.length} 筆推薦</span>
          {summary.win > 0 ? (
            <span className="font-semibold text-emerald-600">· {summary.win} 過盤</span>
          ) : null}
          {summary.lose > 0 ? (
            <span className="font-semibold text-rose-600">· {summary.lose} 未過</span>
          ) : null}
          {summary.pending > 0 ? (
            <span className="font-semibold text-amber-600">· {summary.pending} 未完賽</span>
          ) : null}
        </div>
      </div>

      <div className="divide-y divide-zinc-200 bg-white">
        {orderedRecs.map((rec) => {
          const result = resolveRecommendationResult(rec, game);
          return (
            <div key={rec.id} className="px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-semibold text-zinc-900">{rec.pick}</span>
                    <Badge variant="slate">
                      {PICK_TYPE_LABEL[rec.pick_type as PickType] ?? rec.pick_type}
                    </Badge>
                    {!rec.is_published ? <Badge variant="yellow">草稿</Badge> : null}
                  </div>
                  {rec.analysis?.trim() ? (
                    <p className="mt-1.5 text-xs leading-5 text-zinc-500">{rec.analysis}</p>
                  ) : null}
                </div>
                <RecommendationResultBadge status={result} />
              </div>
            </div>
          );
        })}
      </div>
    </article>
  );
}

function RecordsSidebarControls({
  sport,
  gameDate,
  todayDate,
  tomorrowDate,
  yesterdayDate,
  groupedCount,
  totalWins,
  totalLosses,
  onSelectDate,
  onSelectSport,
  onReload,
}: {
  sport: SportFilter;
  gameDate: string;
  todayDate: string;
  tomorrowDate: string;
  yesterdayDate: string;
  groupedCount: number;
  totalWins: number;
  totalLosses: number;
  onSelectDate: (value: string) => void;
  onSelectSport: (value: SportFilter) => void;
  onReload: () => void;
}) {
  const dateBtnClass = (active: boolean) =>
    `rounded-md px-3 py-2 text-xs font-semibold transition ${
      active
        ? "bg-zinc-900 text-white"
        : "border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50"
    }`;

  const sportBtnClass = (active: boolean) =>
    `rounded-md px-3 py-2 text-xs font-semibold transition ${
      active
        ? "bg-sky-600 text-white"
        : "border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50"
    }`;

  return (
    <section className="space-y-4 rounded-lg border border-zinc-200 bg-white px-4 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="blue">{SPORT_FILTER_LABELS[sport]}</Badge>
        <Badge variant="blue">{gameDate || "全部日期"}</Badge>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <div className="rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2.5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
            有推薦場次
          </p>
          <p className="mt-2 text-2xl font-semibold text-zinc-900">{groupedCount}</p>
        </div>
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2.5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-emerald-700">
            過盤
          </p>
          <p className="mt-2 text-2xl font-semibold text-zinc-900">{totalWins}</p>
        </div>
        <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-rose-700">
            未過
          </p>
          <p className="mt-2 text-2xl font-semibold text-zinc-900">{totalLosses}</p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
            日期切換
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => onSelectDate("")} className={dateBtnClass(gameDate === "")}>
              全部紀錄
            </button>
            <button
              type="button"
              onClick={() => onSelectDate(yesterdayDate)}
              className={dateBtnClass(gameDate === yesterdayDate)}
            >
              昨日
            </button>
            <button
              type="button"
              onClick={() => onSelectDate(todayDate)}
              className={dateBtnClass(gameDate === todayDate)}
            >
              今日
            </button>
            <button
              type="button"
              onClick={() => onSelectDate(tomorrowDate)}
              className={dateBtnClass(gameDate === tomorrowDate)}
            >
              明日
            </button>
            <input
              type="date"
              className={INPUT_CLASS}
              value={gameDate}
              onChange={(event) => onSelectDate(event.target.value)}
            />
          </div>
        </div>

        <button
          type="button"
          onClick={onReload}
          className={`${BTN_SECONDARY} gap-1.5 self-end`}
        >
          <IconRefresh size={14} />
          重新整理
        </button>
      </div>

      <div className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
          運動切換
        </p>
        <div className="flex flex-wrap gap-2">
          {SPORT_FILTER_OPTIONS.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => onSelectSport(item)}
              className={sportBtnClass(sport === item)}
            >
              {SPORT_FILTER_LABELS[item]}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

// Build the query string for /recommendations; mirrors upstream api.ts.
// `base` is the dispatcher-provided `${prefix}/api/admin` subtree.
function buildRecommendationsPath(
  base: string,
  gameDate: string | undefined,
  options: { includeFinal?: boolean; allDates?: boolean; sport?: SportKey },
): string {
  const params = [
    gameDate ? `game_date=${gameDate}` : "",
    options.includeFinal ? "include_final=true" : "",
    options.allDates ? "all_dates=true" : "",
    options.sport ? `sport=${options.sport}` : "",
  ].filter(Boolean);
  return `${base}/recommendations${params.length ? `?${params.join("&")}` : ""}`;
}

export default function SportbotRecordsTab() {
  const PROXY_BASE = `${useServicePrefix("sportbot")}/api/admin`;
  const [records, setRecords] = useState<Recommendation[]>([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState("");
  const [gameDate, setGameDate] = useState("");
  const [sport, setSport] = useState<SportFilter>("all");
  const todayDate = useMemo(() => getOffsetDateValue(0), []);
  const tomorrowDate = useMemo(() => getOffsetDateValue(1), []);
  const yesterdayDate = useMemo(() => getOffsetDateValue(-1), []);

  const showToast = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(""), 2500);
  };

  const load = async (date?: string, nextSport: SportFilter = sport) => {
    setLoading(true);
    try {
      if (nextSport === "all") {
        const results = await Promise.all(
          SPORT_OPTIONS.map((s) =>
            apiFetch<{ recommendations: Recommendation[] }>(
              buildRecommendationsPath(PROXY_BASE, date, {
                includeFinal: true,
                allDates: !date,
                sport: s,
              }),
            ),
          ),
        );
        const allRecs: Recommendation[] = [];
        for (const res of results) {
          allRecs.push(...res.recommendations);
        }
        setRecords(allRecs);
      } else {
        const response = await apiFetch<{ recommendations: Recommendation[] }>(
          buildRecommendationsPath(PROXY_BASE, date, {
            includeFinal: true,
            allDates: !date,
            sport: nextSport,
          }),
        );
        setRecords(response.recommendations);
      }
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "載入推薦紀錄失敗");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(undefined, "all");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSelectDate = async (nextDate: string) => {
    setGameDate(nextDate);
    await load(nextDate || undefined, sport);
  };

  const handleSelectSport = async (nextSport: SportFilter) => {
    setSport(nextSport);
    await load(gameDate || undefined, nextSport);
  };

  const groupedRecords = useMemo(() => {
    const grouped = new Map<number, { game: GameOdds; recs: Recommendation[] }>();

    for (const rec of records) {
      const game = rec.game_odds;
      if (!game) continue;
      const current = grouped.get(rec.game_odds_id);
      if (current) {
        current.recs.push(rec);
      } else {
        grouped.set(rec.game_odds_id, { game, recs: [rec] });
      }
    }

    return Array.from(grouped.values()).sort((left, right) => {
      const dateCompare = (right.game.game_date || "").localeCompare(left.game.game_date || "");
      if (dateCompare !== 0) return dateCompare;

      const leftSeq = Number.parseInt(left.game.game_seq || "9999", 10);
      const rightSeq = Number.parseInt(right.game.game_seq || "9999", 10);
      if (leftSeq !== rightSeq) return leftSeq - rightSeq;

      return (left.game.game_time || "").localeCompare(right.game.game_time || "");
    });
  }, [records]);

  const groupedByDate = useMemo(() => {
    const grouped = new Map<
      string,
      {
        date: string;
        games: { game: GameOdds; recs: Recommendation[] }[];
        summary: { total: number; win: number; lose: number; pending: number; unknown: number };
      }
    >();

    for (const group of groupedRecords) {
      const dateKey = group.game.game_date || "未指定日期";
      const current =
        grouped.get(dateKey) ?? {
          date: dateKey,
          games: [],
          summary: { total: 0, win: 0, lose: 0, pending: 0, unknown: 0 },
        };

      current.games.push(group);
      for (const rec of group.recs) {
        const status = resolveRecommendationResult(rec, group.game);
        current.summary.total += 1;
        if (status === "win") current.summary.win += 1;
        if (status === "lose") current.summary.lose += 1;
        if (status === "pending") current.summary.pending += 1;
        if (status === "unknown") current.summary.unknown += 1;
      }

      grouped.set(dateKey, current);
    }

    return Array.from(grouped.values()).sort((left, right) => right.date.localeCompare(left.date));
  }, [groupedRecords]);

  const totalWins = useMemo(
    () =>
      groupedRecords.reduce(
        (count, group) =>
          count +
          group.recs.filter((rec) => resolveRecommendationResult(rec, group.game) === "win")
            .length,
        0,
      ),
    [groupedRecords],
  );
  const totalLosses = useMemo(
    () =>
      groupedRecords.reduce(
        (count, group) =>
          count +
          group.recs.filter((rec) => resolveRecommendationResult(rec, group.game) === "lose")
            .length,
        0,
      ),
    [groupedRecords],
  );

  return (
    <>
      <div className="space-y-4">
        <RecordsSidebarControls
          sport={sport}
          gameDate={gameDate}
          todayDate={todayDate}
          tomorrowDate={tomorrowDate}
          yesterdayDate={yesterdayDate}
          groupedCount={groupedRecords.length}
          totalWins={totalWins}
          totalLosses={totalLosses}
          onSelectDate={(value) => void handleSelectDate(value)}
          onSelectSport={(value) => void handleSelectSport(value)}
          onReload={() => void load(gameDate || undefined, sport)}
        />

        {loading ? (
          <div className="rounded-lg border border-zinc-200 bg-white px-4 py-16 text-center text-sm text-zinc-500">
            載入中...
          </div>
        ) : groupedRecords.length === 0 ? (
          <div className="rounded-lg border border-zinc-200 bg-white px-4 py-16 text-center text-sm text-zinc-500">
            目前沒有推薦紀錄
          </div>
        ) : (
          <div className="space-y-4">
            {groupedByDate.map((section) => (
              <section
                key={section.date}
                className="overflow-hidden rounded-lg border border-zinc-200 bg-white"
              >
                <div className="border-b border-zinc-200 px-4 py-4">
                  <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
                        推薦日期
                      </p>
                      <h3 className="mt-1 text-lg font-semibold text-zinc-900">{section.date}</h3>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Badge variant="slate">{section.games.length} 場有推薦</Badge>
                      <Badge variant="blue">預測 {section.summary.total} 筆</Badge>
                      <Badge variant="green">過 {section.summary.win} 筆</Badge>
                      {section.summary.lose > 0 ? (
                        <Badge variant="red">沒過 {section.summary.lose} 筆</Badge>
                      ) : null}
                      {section.summary.pending > 0 ? (
                        <Badge variant="yellow">未完賽 {section.summary.pending} 筆</Badge>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="grid gap-3 px-4 py-4 xl:grid-cols-2">
                  {section.games.map(({ game, recs }) => (
                    <RecommendationHistoryCard key={`record:${game.id}`} game={game} recs={recs} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      <Toast message={toast} />
    </>
  );
}
