"use client";

// Ported from sportbot AnalysisTab.tsx — the single most complex tab. Two
// page modes ("markets", "recommended") are exposed through ./analysis.tsx
// and ./recommended.tsx wrappers; callers should never import this file
// directly. The upstream frontend projected sidebar + header content up to
// AdminShell via callbacks, but win369's agent shell doesn't have those
// mount-points, so the sidebar controls are inlined at the top of the
// content area and header-action buttons render inside the stats section.
//
// All HTTP calls flow through ./_lib/api (apiFetch → win369 admin proxy →
// upstream sportbot FastAPI). Icons, Badge/Card/Toast and the .panel /
// .input / .btn-* utility classes come from ./_lib so the port matches
// upstream visually without polluting win369's dark global theme.

import {
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  Download,
  ListChecks,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Trash2,
} from "./_lib/icons";
import {
  useSportbotApi,
  SPORT_LABELS,
  SPORT_FILTER_LABELS,
  SPORT_OPTIONS,
  SPORT_FILTER_OPTIONS,
  type GameOdds,
  type OddsResponse,
  type Recommendation,
  type SportKey,
  type SportFilter,
} from "./_lib/api";
import { Badge, Toast } from "./_lib/ui";
import "./_lib/theme.css";

type PickType = "handicap" | "total" | "moneyline";
type PickSide = "away" | "home" | "draw" | "over" | "under";
type TeamRowKey = "away" | "home" | "draw";
type MarketStatus = "idle" | "cart" | "saved";
type AnalysisViewMode = "all" | "recommended";
export type AnalysisPageMode = "markets" | "recommended";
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
  result?: "win" | "lose";
}

interface BoardRow {
  key: TeamRowKey;
  team: string;
  twHandicap?: MarketCell;
  twMoneyline?: MarketCell;
  twTotal?: MarketCell;
}

interface CartItem {
  cartId: string;
  gameOddsId: number;
  gameDate: string;
  gameTime: string;
  awayTeam: string;
  homeTeam: string;
  pick: string;
  pick_type: PickType;
  side: PickSide;
  pick_result_side?: TeamRowKey | null;
  analysis: string;
  is_published: boolean;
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

const PICK_TONE: Record<PickSide, string> = {
  away: "border-sky-200/90 bg-sky-50/70 text-sky-700",
  home: "border-amber-200/90 bg-amber-50/70 text-amber-700",
  draw: "border-violet-200/90 bg-violet-50/70 text-violet-700",
  over: "border-emerald-200/90 bg-emerald-50/70 text-emerald-700",
  under: "border-rose-200/90 bg-rose-50/70 text-rose-700",
};

const PICK_TONE_ACTIVE: Record<PickSide, string> = {
  away: "border-sky-300 bg-sky-100/85 text-sky-800",
  home: "border-amber-300 bg-amber-100/85 text-amber-800",
  draw: "border-violet-300 bg-violet-100/85 text-violet-800",
  over: "border-emerald-300 bg-emerald-100/85 text-emerald-800",
  under: "border-rose-300 bg-rose-100/85 text-rose-800",
};

const PICK_STATUS_LABEL: Record<Exclude<MarketStatus, "idle">, string> = {
  cart: "已選",
  saved: "已推薦",
};

const PAGE_META: Record<
  AnalysisPageMode,
  {
    title: string;
    description: string;
    searchPlaceholder: string;
    emptyTitle: string;
  }
> = {
  markets: {
    title: "賽事分析",
    description: "先切運動與日期，再直接點盤口加入右側推薦列表。",
    searchPlaceholder: "搜尋隊伍、聯盟或場次時間",
    emptyTitle: "目前沒有盤口資料",
  },
  recommended: {
    title: "已推薦",
    description: "這頁只保留推薦單管理，集中調整內容、草稿與發布狀態。",
    searchPlaceholder: "搜尋已推薦賽事或聯盟",
    emptyTitle: "目前沒有已推薦的賽事",
  },
};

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

function makeCartId(gameOddsId: number, pickType: string, pick: string): string {
  return `${gameOddsId}:${pickType}:${pick}`;
}

function matchPickValue(value: string, pick: OddsPick): boolean {
  const matchValues = pick.matchValues ?? [pick.value];
  return matchValues.includes(value);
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
    const awayOddsText = game.tw_handicap_odds ? ` ${game.tw_handicap_odds}` : "";

    awayRow.twHandicap = {
      text: normalizeCellText(`${awaySideLabel} ${awaySpread}${awayOddsText}`),
      result:
        game.tw_handicap_result_side === "away"
          ? "win"
          : game.tw_handicap_result_side === "home"
            ? "lose"
            : undefined,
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
      result:
        game.tw_handicap_result_side === "home"
          ? "win"
          : game.tw_handicap_result_side === "away"
            ? "lose"
            : undefined,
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
      result:
        game.tw_moneyline_result_side === "away"
          ? "win"
          : game.tw_moneyline_result_side === "home"
            ? "lose"
            : undefined,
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
      result:
        game.tw_moneyline_result_side === "home"
          ? "win"
          : game.tw_moneyline_result_side === "away"
            ? "lose"
            : undefined,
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
      result:
        game.tw_moneyline_result_side === "draw"
          ? "win"
          : game.tw_moneyline_result_side === "away" ||
              game.tw_moneyline_result_side === "home"
            ? "lose"
            : undefined,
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
    const awayTotalOdds = game.tw_total_odds ? ` ${game.tw_total_odds}` : "";
    const awayTotalSide: PickSide = awayTotalLabel === "小" ? "under" : "over";
    const homeTotalSide: PickSide = awayTotalSide === "over" ? "under" : "over";

    awayRow.twTotal = {
      text: normalizeCellText(
        `${game.away_team} ${awayTotalLabel} ${game.tw_total_line}${awayTotalOdds}`,
      ),
      result:
        game.tw_total_result_side === "away"
          ? "win"
          : game.tw_total_result_side === "home"
            ? "lose"
            : undefined,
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
      text: normalizeCellText(
        `${game.home_team} ${homeTotalLabel} ${game.tw_total_line}`,
      ),
      result:
        game.tw_total_result_side === "home"
          ? "win"
          : game.tw_total_result_side === "away"
            ? "lose"
            : undefined,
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
  if (game.game_status !== "final") return "pending";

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
              entry.cell?.pick &&
              matchesRecommendationPickText(rec.pick, entry.cell.pick),
          )
      : rec.pick_type === "moneyline"
        ? boardRows
            .map((row) => ({ rowKey: row.key, cell: row.twMoneyline }))
            .find(
              (entry) =>
                entry.cell?.pick &&
                matchesRecommendationPickText(rec.pick, entry.cell.pick),
            )
        : boardRows
            .map((row) => ({ rowKey: row.key, cell: row.twTotal }))
            .find(
              (entry) =>
                entry.cell?.pick &&
                matchesRecommendationPickText(rec.pick, entry.cell.pick),
            );

  if (!matchEntry) return "unknown";
  return matchEntry.rowKey === resultField ? "win" : "lose";
}

function RecommendationResultBadge({
  status,
}: {
  status: RecommendationResultStatus;
}) {
  if (status === "win") return <Badge variant="green">過盤</Badge>;
  if (status === "lose") return <Badge variant="red">未過</Badge>;
  if (status === "pending") return <Badge variant="yellow">未完賽</Badge>;
  return <Badge variant="slate">待確認</Badge>;
}

function MarketBoardCell({
  cell,
  status,
  locked = false,
  onSelect,
}: {
  cell?: MarketCell;
  status: MarketStatus;
  locked?: boolean;
  onSelect: (pick: OddsPick) => void;
}) {
  if (!cell) {
    return (
      <div className="min-h-[40px] rounded-lg border border-slate-200 bg-slate-50" />
    );
  }

  if (!cell.pick) {
    return (
      <div className="flex min-h-[40px] items-center rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] leading-4.5 text-slate-400">
        {cell.text}
      </div>
    );
  }

  const pick = cell.pick;
  const active = status !== "idle";
  const disabled = status === "saved" || locked;
  const finalWin = locked && cell.result === "win";
  const finalLose = locked && cell.result === "lose";
  const title = locked
    ? "已完賽，不能建立推薦"
    : status === "cart"
      ? "再點一次可取消選取"
      : status === "saved"
        ? "這筆推薦已建立"
        : "加入推薦列表";

  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={status === "cart"}
      onClick={() => onSelect(pick)}
      title={title}
      className={`flex min-h-[40px] w-full items-start justify-between gap-2 rounded-lg border px-2 py-1.5 text-left text-[11px] font-medium leading-4.5 transition ${
        finalWin
          ? "border-emerald-300 bg-emerald-50 text-emerald-800"
          : finalLose
            ? "border-slate-200 bg-slate-100 text-slate-400"
            : locked
              ? "border-slate-200 bg-slate-100 text-slate-400"
              : active
                ? PICK_TONE_ACTIVE[pick.side]
                : `${PICK_TONE[pick.side]} hover:shadow-sm`
      } ${status === "cart" ? "shadow-sm ring-1 ring-sky-300/40" : ""} ${
        disabled ? "cursor-default opacity-85" : "cursor-pointer"
      }`}
    >
      <span className="leading-5">{cell.text}</span>
      {finalWin ? (
        <span className="rounded-full border border-emerald-200 bg-white/95 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
          過盤
        </span>
      ) : active ? (
        <span className="rounded-full border border-slate-200 bg-slate-50/95 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
          {PICK_STATUS_LABEL[status as Exclude<MarketStatus, "idle">]}
        </span>
      ) : null}
    </button>
  );
}

function GameMarketCard({
  game,
  recs,
  cartIds,
  viewMode,
  onTogglePick,
  onAddCustom,
  onSaveRecommendation,
  onDelete,
}: {
  game: GameOdds;
  recs: Recommendation[];
  cartIds: Set<string>;
  viewMode: AnalysisViewMode;
  onTogglePick: (game: GameOdds, pick: OddsPick) => void;
  onAddCustom: (game: GameOdds) => void;
  onSaveRecommendation: (
    rec: Recommendation,
    patch: Pick<Recommendation, "pick" | "pick_type" | "analysis" | "is_published">,
  ) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
}) {
  const boardRows = buildBoardRows(game);
  const isFinal = game.game_status === "final";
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

  const getStatus = (pick?: OddsPick): MarketStatus => {
    if (!pick) return "idle";
    const cartId = makeCartId(game.id, pick.pick_type, pick.value);
    if (cartIds.has(cartId)) return "cart";
    if (
      recs.some(
        (rec) =>
          rec.pick_type === pick.pick_type && matchPickValue(rec.pick, pick),
      )
    ) {
      return "saved";
    }
    return "idle";
  };

  const recommendationSummary =
    orderedRecs.length > 0 ? (
      <div className="flex flex-wrap gap-1.5">
        {orderedRecs.map((rec) => (
          <div
            key={rec.id}
            title={rec.analysis || rec.pick}
            className="inline-flex min-w-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/88 px-2 py-1.5"
          >
            <Badge variant="slate">
              {PICK_TYPE_LABEL[rec.pick_type as PickType] ?? rec.pick_type}
            </Badge>
            <span className="max-w-[220px] truncate text-xs font-semibold text-slate-700">
              {rec.pick}
            </span>
            <Badge variant={rec.is_published ? "green" : "yellow"}>
              {rec.is_published ? "已發布" : "草稿"}
            </Badge>
          </div>
        ))}
      </div>
    ) : null;

  const recommendationEditors =
    orderedRecs.length > 0 ? (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-500">
            推薦單
          </p>
          <span className="text-[11px] text-slate-500">
            {orderedRecs.length} 筆可直接修改
          </span>
        </div>

        <div className="grid gap-3 2xl:grid-cols-2">
          {orderedRecs.map((rec) => (
            <RecommendationEditorCard
              key={`${rec.id}:${rec.pick}:${rec.pick_type}:${rec.analysis}:${rec.is_published}`}
              rec={rec}
              onSave={onSaveRecommendation}
              onDelete={onDelete}
            />
          ))}
        </div>
      </div>
    ) : (
      <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-10 text-center text-sm text-slate-400">
        目前沒有推薦單
      </div>
    );

  if (viewMode === "recommended") {
    return (
      <article className="panel overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-3.5 py-3 sm:px-4">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge variant="blue">{sportLabel}</Badge>
              {leagueLabel !== sportLabel ? (
                <Badge variant="slate">{leagueLabel}</Badge>
              ) : null}
              <span className="rounded-full border border-slate-200 bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">
                {game.game_time}
              </span>
              <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-slate-800 sm:text-base">
                <span className="truncate">{game.away_team}</span>
                <span className="text-slate-400">
                  {hasScore ? `${game.away_score} : ${game.home_score}` : "@"}
                </span>
                <span className="truncate">{game.home_team}</span>
              </div>
              <Badge variant="blue">{recs.length} 筆已推薦</Badge>
              {isFinal ? <Badge variant="red">已完賽</Badge> : null}
            </div>
            <p className="text-xs leading-5 text-slate-500">
              這裡只顯示推薦單，不顯示盤口表，方便集中調整內容與發布狀態。
            </p>
          </div>

          <button
            type="button"
            onClick={() => onAddCustom(game)}
            disabled={isFinal}
            className="btn-secondary shrink-0 px-3 py-1.5 text-xs"
          >
            新增自訂推薦
          </button>
        </div>

        <div className="px-3.5 py-3 sm:px-4">{recommendationEditors}</div>
      </article>
    );
  }

  return (
    <article className="panel overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-3.5 py-3 sm:px-4">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <Badge variant="blue">{sportLabel}</Badge>
            {leagueLabel !== sportLabel ? (
              <Badge variant="slate">{leagueLabel}</Badge>
            ) : null}
            <span className="rounded-full border border-slate-200 bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">
              {game.game_time}
            </span>
            <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-slate-800 sm:text-base">
              <span className="truncate">{game.away_team}</span>
              <span className="text-slate-400">
                {hasScore ? `${game.away_score} : ${game.home_score}` : "@"}
              </span>
              <span className="truncate">{game.home_team}</span>
            </div>
            {recs.length > 0 ? (
              <Badge variant="blue">{recs.length} 筆已推薦</Badge>
            ) : null}
            {isFinal ? <Badge variant="red">已完賽</Badge> : null}
          </div>

          {recommendationSummary}
        </div>

        <button
          type="button"
          onClick={() => onAddCustom(game)}
          disabled={isFinal}
          className="btn-secondary shrink-0 px-3 py-1.5 text-xs"
        >
          新增自訂推薦
        </button>
      </div>

      <div className="px-3.5 py-3 sm:px-4">
        <table className="w-full table-fixed border-separate border-spacing-0 text-[11px] sm:text-xs">
          <thead>
            <tr>
              <th className="w-14 border border-slate-200 bg-slate-100 px-2 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-700">
                時間
              </th>
              <th className="w-24 border-y border-r border-slate-200 bg-slate-100 px-2 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-700">
                對戰隊伍
              </th>
              <th className="border-y border-r border-slate-200 bg-amber-50 px-2 py-2 text-center text-[10px] font-semibold uppercase tracking-[0.16em] text-amber-700">
                讓分
              </th>
              <th className="border-y border-r border-slate-200 bg-indigo-50 px-2 py-2 text-center text-[10px] font-semibold uppercase tracking-[0.16em] text-indigo-700">
                不讓分
              </th>
              <th className="border-y border-r border-slate-200 bg-emerald-50 px-2 py-2 text-center text-[10px] font-semibold uppercase tracking-[0.16em] text-emerald-700">
                大小
              </th>
            </tr>
          </thead>
          <tbody>
            {boardRows.map((row, index) => (
              <tr key={row.key}>
                {index === 0 ? (
                  <td
                    rowSpan={boardRows.length}
                    className="border-x border-b border-slate-200 bg-slate-50/88 px-2 py-2.5 align-middle text-[10px] font-semibold text-slate-500"
                  >
                    {game.game_time}
                  </td>
                ) : null}

                <td className="border-r border-b border-slate-200 bg-slate-50/88 px-2 py-2 font-semibold leading-4.5 text-slate-800">
                  {row.team}
                </td>
                <td className="border-r border-b border-slate-200 bg-slate-50 p-1">
                  <MarketBoardCell
                    cell={row.twHandicap}
                    status={getStatus(row.twHandicap?.pick)}
                    locked={isFinal}
                    onSelect={(pick) => onTogglePick(game, pick)}
                  />
                </td>
                <td className="border-r border-b border-slate-200 bg-slate-50 p-1">
                  <MarketBoardCell
                    cell={row.twMoneyline}
                    status={getStatus(row.twMoneyline?.pick)}
                    locked={isFinal}
                    onSelect={(pick) => onTogglePick(game, pick)}
                  />
                </td>
                <td className="border-r border-b border-slate-200 bg-slate-50 p-1">
                  <MarketBoardCell
                    cell={row.twTotal}
                    status={getStatus(row.twTotal?.pick)}
                    locked={isFinal}
                    onSelect={(pick) => onTogglePick(game, pick)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </article>
  );
}

function RecommendationEditorCard({
  rec,
  onSave,
  onDelete,
}: {
  rec: Recommendation;
  onSave: (
    rec: Recommendation,
    patch: Pick<Recommendation, "pick" | "pick_type" | "analysis" | "is_published">,
  ) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
}) {
  const [pick, setPick] = useState(rec.pick);
  const [pickType, setPickType] = useState(
    (rec.pick_type as PickType) ?? "moneyline",
  );
  const [analysis, setAnalysis] = useState(rec.analysis ?? "");
  const [isPublished, setIsPublished] = useState(rec.is_published);
  const [saving, setSaving] = useState(false);

  const dirty =
    pick !== rec.pick ||
    pickType !== rec.pick_type ||
    analysis !== (rec.analysis ?? "") ||
    isPublished !== rec.is_published;

  const resetDraft = () => {
    setPick(rec.pick);
    setPickType((rec.pick_type as PickType) ?? "moneyline");
    setAnalysis(rec.analysis ?? "");
    setIsPublished(rec.is_published);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(rec, {
        pick: pick.trim(),
        pick_type: pickType,
        analysis,
        is_published: isPublished,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-[22px] border border-slate-200 bg-slate-50/94 p-3.5 shadow-[0_18px_36px_-26px_rgba(15,23,42,0.12)]">
      <div className="flex items-start justify-between gap-3 border-b border-dashed border-slate-200 pb-2.5">
        <div className="min-w-0 space-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="rounded-full bg-slate-700 px-2.5 py-1 text-[10px] font-semibold tracking-[0.12em] text-white">
              推薦單
            </span>
            <Badge variant="slate">{PICK_TYPE_LABEL[pickType] ?? pickType}</Badge>
            <Badge variant={isPublished ? "green" : "yellow"}>
              {isPublished ? "已發布" : "草稿"}
            </Badge>
            {dirty ? <Badge variant="blue">待儲存</Badge> : null}
          </div>
          <p className="text-xs text-slate-500">可直接修改推薦內容、分析與發布狀態</p>
        </div>

        <button
          type="button"
          aria-label="刪除推薦"
          onClick={() => void onDelete(rec.id)}
          className="btn-ghost h-8 w-8 px-0 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
        >
          <Trash2 size={14} />
        </button>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-[116px_minmax(0,1fr)]">
        <div>
          <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">
            類型
          </label>
          <select
            className="input"
            value={pickType}
            onChange={(event) => setPickType(event.target.value as PickType)}
          >
            <option value="handicap">讓分</option>
            <option value="moneyline">不讓分</option>
            <option value="total">大小分</option>
          </select>
        </div>

        <div>
          <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">
            推薦內容
          </label>
          <input
            className="input"
            value={pick}
            onChange={(event) => setPick(event.target.value)}
          />
        </div>
      </div>

      <div className="mt-3">
        <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">
          分析內容
        </label>
        <textarea
          rows={2}
          className="input h-auto min-h-[84px] resize-none py-2"
          value={analysis}
          onChange={(event) => setAnalysis(event.target.value)}
          placeholder="補充盤口理由、傷兵資訊或節奏判斷"
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600">
          <input
            type="checkbox"
            checked={isPublished}
            onChange={(event) => setIsPublished(event.target.checked)}
            className="h-3.5 w-3.5"
          />
          送出後立即發布
        </label>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={resetDraft}
            disabled={!dirty || saving}
            className="btn-ghost flex items-center gap-1.5 px-2.5 py-1.5 text-xs"
          >
            <RotateCcw size={13} />
            還原
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={!dirty || !pick.trim() || saving}
            className="btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-xs"
          >
            <Save size={13} />
            {saving ? "儲存中..." : "儲存修改"}
          </button>
        </div>
      </div>
    </div>
  );
}

function RecommendationCart({
  items,
  submitting,
  publishAll,
  oddsSource,
  onTogglePublishAll,
  onUpdate,
  onRemove,
  onClear,
  onSubmit,
}: {
  items: CartItem[];
  submitting: boolean;
  publishAll: boolean;
  oddsSource: OddsResponse["source"];
  onTogglePublishAll: (checked: boolean) => void;
  onUpdate: (cartId: string, patch: Partial<CartItem>) => void;
  onRemove: (cartId: string) => void;
  onClear: () => void;
  onSubmit: () => Promise<void>;
}) {
  const publishCount = items.filter((item) => item.is_published).length;

  return (
    <section className="panel overflow-hidden xl:flex xl:h-[calc(100vh-128px)] xl:flex-col">
      <div className="border-b border-slate-200 px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold tracking-[0.02em] text-slate-900">
                推薦列表
              </h2>
              <Badge variant="blue">{items.length} 筆待送出</Badge>
            </div>
            <Badge variant={oddsSource === "database" ? "slate" : "blue"}>
              {oddsSource === "database"
                ? "資料庫"
                : oddsSource === "sync"
                  ? "同步結果"
                  : "無資料"}
            </Badge>
          </div>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-2">
          <div className="rounded-2xl border border-amber-200 bg-amber-50/72 px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-700/80">
              待送出
            </p>
            <p className="mt-2 text-2xl font-semibold text-slate-900">
              {items.length}
            </p>
          </div>
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/72 px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-emerald-700/80">
              勾選發布
            </p>
            <p className="mt-2 text-2xl font-semibold text-slate-900">
              {publishCount}
            </p>
          </div>
        </div>

        <label className="mt-3 flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/88 px-3 py-2 text-xs font-medium text-slate-600">
          <input
            type="checkbox"
            checked={publishAll}
            onChange={(event) => onTogglePublishAll(event.target.checked)}
            className="h-3.5 w-3.5"
          />
          全部勾選發布
        </label>
      </div>

      <div className="px-4 py-3 xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
        {items.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-10 text-center">
            <ListChecks
              className="mx-auto mb-3 text-slate-400"
              size={28}
            />
            <p className="text-sm font-medium text-slate-500">尚未選取推薦</p>
          </div>
        ) : (
          <div className="space-y-3">
            {items.map((item) => (
              <div
                key={item.cartId}
                className="rounded-2xl border border-slate-200 bg-slate-50/88 p-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="slate">
                        {PICK_TYPE_LABEL[item.pick_type]}
                      </Badge>
                      <Badge variant="blue">{item.gameTime}</Badge>
                    </div>
                    <p className="mt-2 text-sm font-semibold text-slate-800">
                      {item.awayTeam} @ {item.homeTeam}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemove(item.cartId)}
                    className="btn-ghost px-2 py-1 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>

                <div className="mt-2.5 grid gap-3 sm:grid-cols-[minmax(0,1fr)_120px]">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">
                      推薦內容
                    </label>
                    <input
                      className="input"
                      value={item.pick}
                      onChange={(event) =>
                        onUpdate(item.cartId, { pick: event.target.value })
                      }
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">
                      類型
                    </label>
                    <select
                      className="input"
                      value={item.pick_type}
                      onChange={(event) =>
                        onUpdate(item.cartId, {
                          pick_type: event.target.value as PickType,
                        })
                      }
                    >
                      <option value="handicap">讓分</option>
                      <option value="moneyline">不讓分</option>
                      <option value="total">大小分</option>
                    </select>
                  </div>
                </div>

                <div className="mt-2.5">
                  <label className="mb-1.5 block text-xs font-medium text-slate-500">
                    分析內容
                  </label>
                  <textarea
                    rows={2}
                    className="input h-auto min-h-[80px] resize-none py-2"
                    value={item.analysis}
                    onChange={(event) =>
                      onUpdate(item.cartId, { analysis: event.target.value })
                    }
                    placeholder="簡短描述推薦邏輯、傷兵或盤口理由"
                  />
                </div>

                <div className="mt-2.5 flex items-center justify-between">
                  <label className="flex items-center gap-2 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={item.is_published}
                      onChange={(event) =>
                        onUpdate(item.cartId, {
                          is_published: event.target.checked,
                        })
                      }
                      className="h-3.5 w-3.5"
                    />
                    送出後立即發布
                  </label>
                  <span className="text-[11px] font-medium text-slate-500">
                    {item.gameDate}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-slate-200 bg-slate-50/94 px-4 py-3 backdrop-blur">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClear}
            disabled={items.length === 0 || submitting}
            className="btn-secondary flex-1"
          >
            清空
          </button>
          <button
            type="button"
            onClick={() => void onSubmit()}
            disabled={items.length === 0 || submitting}
            className="btn-primary flex-[1.4]"
          >
            {submitting ? "送出中..." : `送出 ${items.length} 筆推薦`}
          </button>
        </div>
      </div>
    </section>
  );
}

function AnalysisSidebarControls({
  pageMode,
  sport,
  activeDateValue,
  todayDate,
  tomorrowDate,
  yesterdayDate,
  onSelectDate,
  onSelectSport,
}: {
  pageMode: AnalysisPageMode;
  sport: SportFilter;
  activeDateValue: string;
  todayDate: string;
  tomorrowDate: string;
  yesterdayDate: string;
  onSelectDate: (value: string) => void;
  onSelectSport: (value: SportFilter) => void;
}) {
  return (
    <div className="space-y-4">
      <section className="panel p-3">
        <div className="space-y-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-500">
              日期切換
            </p>
            <p className="mt-1 text-xs text-slate-500">
              先決定賽事日期，再往下選擇運動與操作。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onSelectDate(yesterdayDate)}
              className={`rounded-xl px-3 py-2 text-xs font-semibold transition ${
                activeDateValue === yesterdayDate
                  ? "bg-slate-700 text-white shadow-sm"
                  : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              }`}
            >
              昨日
            </button>
            <button
              type="button"
              onClick={() => onSelectDate(todayDate)}
              className={`rounded-xl px-3 py-2 text-xs font-semibold transition ${
                activeDateValue === todayDate
                  ? "bg-slate-700 text-white shadow-sm"
                  : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              }`}
            >
              今日
            </button>
            <button
              type="button"
              onClick={() => onSelectDate(tomorrowDate)}
              className={`rounded-xl px-3 py-2 text-xs font-semibold transition ${
                activeDateValue === tomorrowDate
                  ? "bg-slate-700 text-white shadow-sm"
                  : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              }`}
            >
              明日
            </button>
          </div>
          <input
            type="date"
            className="input w-full"
            value={activeDateValue}
            onChange={(event) => onSelectDate(event.target.value)}
          />
        </div>
      </section>

      <section className="panel p-3">
        <div className="space-y-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-500">
              運動切換
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {pageMode === "markets"
                ? "選擇聯盟後即可直接查看盤口與建立推薦。"
                : "切換聯盟後可集中管理該聯盟的推薦單。"}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {SPORT_FILTER_OPTIONS.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => onSelectSport(item)}
                className={`rounded-xl px-3 py-2 text-xs font-semibold transition ${
                  sport === item
                    ? "bg-sky-600 text-white shadow-sm"
                    : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                }`}
              >
                {SPORT_FILTER_LABELS[item]}
              </button>
            ))}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white/88 px-3 py-2.5 text-xs leading-5 text-slate-500">
            {pageMode === "markets"
              ? "賽事分析頁只保留選盤與送出流程；已建立的推薦與歷史表現分別移到左側的「已推薦」與「推薦紀錄」。"
              : "已推薦頁不顯示盤口表，只保留推薦單編輯、發布與刪除。"}
          </div>
        </div>
      </section>
    </div>
  );
}

export default function AnalysisTab({
  pageMode = "markets",
}: {
  pageMode?: AnalysisPageMode;
}) {
  const api = useSportbotApi();
  const [odds, setOdds] = useState<GameOdds[]>([]);
  const [recs, setRecs] = useState<Recommendation[]>([]);
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [publishAll, setPublishAll] = useState(false);
  const [sport, setSport] = useState<SportFilter>("all");
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState("");
  const [gameDate, setGameDate] = useState("");
  const [query, setQuery] = useState("");
  const [expectedCount, setExpectedCount] = useState<number | null>(null);
  const [oddsSource, setOddsSource] =
    useState<OddsResponse["source"]>("empty");
  const todayDate = useMemo(() => getOffsetDateValue(0), []);
  const tomorrowDate = useMemo(() => getOffsetDateValue(1), []);
  const yesterdayDate = useMemo(() => getOffsetDateValue(-1), []);
  const deferredQuery = useDeferredValue(query);
  const pageMeta = PAGE_META[pageMode];
  const cardViewMode: AnalysisViewMode =
    pageMode === "recommended" ? "recommended" : "all";

  const showToast = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(""), 2500);
  };

  const applyOddsResponse = (response: OddsResponse) => {
    setOdds(response.odds);
    setExpectedCount(response.expected_count);
    setOddsSource(response.source);
    const availableGameIds = new Set(
      response.odds
        .filter((game) => game.game_status !== "final")
        .map((game) => game.id),
    );
    setCartItems((prev) => {
      const next = prev.filter((item) => availableGameIds.has(item.gameOddsId));
      if (next.length !== prev.length) {
        setPublishAll(next.length > 0 && next.every((item) => item.is_published));
        showToast("已自動移除完賽場次的待送出推薦");
      }
      return next;
    });
  };

  const load = async (date?: string, nextSport: SportFilter = sport) => {
    const resolvedDate = date ?? (gameDate || todayDate);
    setLoading(true);
    try {
      if (nextSport === "all") {
        const results = await Promise.all(
          SPORT_OPTIONS.map((s) =>
            Promise.all([
              api.odds.list(resolvedDate, s),
              api.recommendations.list(resolvedDate, { sport: s }),
            ]),
          ),
        );
        const allOdds: GameOdds[] = [];
        const allRecs: Recommendation[] = [];
        for (const [oddsRes, recsRes] of results) {
          allOdds.push(...oddsRes.odds);
          allRecs.push(...recsRes.recommendations);
        }
        const lastSource = results[results.length - 1][0];
        applyOddsResponse({
          odds: allOdds,
          count: allOdds.length,
          expected_count: null,
          source: lastSource.source,
          sport: "nba",
        });
        setRecs(allRecs);
      } else {
        const [oddsRes, recsRes] = await Promise.all([
          api.odds.list(resolvedDate, nextSport as SportKey),
          api.recommendations.list(resolvedDate, {
            sport: nextSport as SportKey,
          }),
        ]);
        applyOddsResponse(oddsRes);
        setRecs(recsRes.recommendations);
      }
    } catch (error: unknown) {
      showToast(error instanceof Error ? error.message : "載入盤口失敗");
    } finally {
      setLoading(false);
    }
  };

  const handleSelectDate = async (nextDate: string) => {
    setGameDate(nextDate);
    await load(nextDate || todayDate, sport);
  };

  const handleSelectSport = async (nextSport: SportFilter) => {
    setSport(nextSport);
    await load(gameDate || todayDate, nextSport);
  };

  useEffect(() => {
    let cancelled = false;

    const initialize = async () => {
      setLoading(true);
      try {
        const results = await Promise.all(
          SPORT_OPTIONS.map((s) =>
            Promise.all([
              api.odds.list(todayDate, s),
              api.recommendations.list(todayDate, { sport: s }),
            ]),
          ),
        );
        if (cancelled) return;
        const allOdds: GameOdds[] = [];
        const allRecs: Recommendation[] = [];
        for (const [oddsRes, recsRes] of results) {
          allOdds.push(...oddsRes.odds);
          allRecs.push(...recsRes.recommendations);
        }
        const lastSource = results[results.length - 1][0];
        applyOddsResponse({
          odds: allOdds,
          count: allOdds.length,
          expected_count: null,
          source: lastSource.source,
          sport: "nba",
        });
        setRecs(allRecs);
      } catch (error: unknown) {
        if (cancelled) return;
        showToast(error instanceof Error ? error.message : "載入盤口失敗");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void initialize();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cartIds = useMemo(
    () => new Set(cartItems.map((item) => item.cartId)),
    [cartItems],
  );
  const recommendedGameIds = useMemo(
    () => new Set(recs.map((rec) => rec.game_odds_id)),
    [recs],
  );
  const recommendedGamesCount = recommendedGameIds.size;
  const normalizedQuery = deferredQuery.trim().toLowerCase();
  const filteredOdds = useMemo(() => {
    return odds.filter((game) => {
      if (pageMode === "recommended" && !recommendedGameIds.has(game.id)) {
        return false;
      }
      if (!normalizedQuery) return true;
      const haystack = [
        SPORT_LABELS[game.sport],
        game.league,
        game.away_team,
        game.home_team,
        game.game_time,
        game.game_seq,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [normalizedQuery, odds, pageMode, recommendedGameIds]);

  const stats = useMemo(
    () => ({
      games: odds.length,
      scheduled: expectedCount ?? 0,
      saved: recs.length,
      cart: cartItems.length,
      published: recs.filter((rec) => rec.is_published).length,
      draft: recs.filter((rec) => !rec.is_published).length,
      final: odds.filter((game) => game.game_status === "final").length,
    }),
    [cartItems.length, expectedCount, odds, recs],
  );

  const toggleCartPick = (game: GameOdds, pick: OddsPick) => {
    if (game.game_status === "final") {
      showToast("已完賽，不能建立推薦");
      return;
    }

    const cartId = makeCartId(game.id, pick.pick_type, pick.value);
    const alreadySaved = recs.some(
      (rec) =>
        rec.game_odds_id === game.id &&
        rec.pick_type === pick.pick_type &&
        matchPickValue(rec.pick, pick),
    );
    if (alreadySaved) {
      showToast("這筆推薦已經存在");
      return;
    }

    setCartItems((prev) => {
      if (prev.some((item) => item.cartId === cartId)) {
        const next = prev.filter((item) => item.cartId !== cartId);
        if (next.length > 0) {
          setPublishAll(next.every((item) => item.is_published));
        }
        return next;
      }

      return [
        ...prev,
        {
          cartId,
          gameOddsId: game.id,
          gameDate: game.game_date,
          gameTime: game.game_time,
          awayTeam: game.away_team,
          homeTeam: game.home_team,
          pick: pick.value,
          pick_type: pick.pick_type,
          side: pick.side,
          pick_result_side: pick.resultSide,
          analysis: "",
          is_published: publishAll,
        },
      ];
    });
  };

  const addCustomCartItem = (game: GameOdds) => {
    if (game.game_status === "final") {
      showToast("已完賽，不能建立推薦");
      return;
    }

    const cartId = `${game.id}:custom:${Date.now()}`;
    setCartItems((prev) => [
      ...prev,
      {
        cartId,
        gameOddsId: game.id,
        gameDate: game.game_date,
        gameTime: game.game_time,
        awayTeam: game.away_team,
        homeTeam: game.home_team,
        pick: "",
        pick_type: "moneyline",
        side: "away",
        pick_result_side: null,
        analysis: "",
        is_published: publishAll,
      },
    ]);
  };

  const updateCartItem = (cartId: string, patch: Partial<CartItem>) => {
    setCartItems((prev) => {
      const next = prev.map((item) =>
        item.cartId === cartId ? { ...item, ...patch } : item,
      );
      if ("is_published" in patch && next.length > 0) {
        setPublishAll(next.every((item) => item.is_published));
      }
      return next;
    });
  };

  const togglePublishAll = (checked: boolean) => {
    setPublishAll(checked);
    setCartItems((prev) =>
      prev.map((item) => ({ ...item, is_published: checked })),
    );
  };

  const removeCartItem = (cartId: string) => {
    setCartItems((prev) => {
      const next = prev.filter((item) => item.cartId !== cartId);
      if (next.length > 0) {
        setPublishAll(next.every((item) => item.is_published));
      }
      return next;
    });
  };

  const handleSync = async () => {
    if (sport === "all") return;
    setSyncing(true);
    try {
      const syncDate = gameDate || todayDate;
      const result = await api.odds.sync(syncDate, sport as SportKey);
      showToast(
        `已同步 ${SPORT_LABELS[sport as SportKey]} ${syncDate} 盤口，共 ${result.count} 場`,
      );
      await load(syncDate, sport);
    } catch (error: unknown) {
      showToast(error instanceof Error ? error.message : "同步盤口失敗");
    }
    setSyncing(false);
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    try {
      const syncDate = gameDate || todayDate;
      let totalCount = 0;
      for (const s of SPORT_OPTIONS) {
        const result = await api.odds.sync(syncDate, s);
        totalCount += result.count;
      }
      showToast(`已同步全部運動 ${syncDate} 盤口，共 ${totalCount} 場`);
      await load(syncDate, sport);
    } catch (error: unknown) {
      showToast(error instanceof Error ? error.message : "全部同步失敗");
    }
    setSyncingAll(false);
  };

  const handleDelete = async (id: number) => {
    if (!confirm("確定刪除此推薦？")) return;
    await api.recommendations.delete(id);
    showToast("已刪除");
    await load(gameDate || todayDate, sport);
  };

  const handleSaveRecommendation = async (
    rec: Recommendation,
    patch: Pick<Recommendation, "pick" | "pick_type" | "analysis" | "is_published">,
  ) => {
    await api.recommendations.save({
      id: rec.id,
      game_odds_id: rec.game_odds_id,
      game_date: rec.game_date,
      pick: patch.pick.trim(),
      pick_type: patch.pick_type,
      pick_result_side: rec.pick_result_side ?? null,
      analysis: patch.analysis,
      is_published: patch.is_published,
    });
    showToast("已更新推薦");
    await load(gameDate || todayDate, sport);
  };

  const handleSubmitCart = async () => {
    setSubmitting(true);
    try {
      for (const item of cartItems) {
        if (!item.pick.trim()) continue;
        await api.recommendations.save({
          game_odds_id: item.gameOddsId,
          game_date: item.gameDate,
          pick: item.pick.trim(),
          pick_type: item.pick_type,
          pick_result_side: item.pick_result_side ?? null,
          analysis: item.analysis,
          is_published: item.is_published,
        });
      }
      showToast(`已送出 ${cartItems.length} 筆推薦`);
      setCartItems([]);
      await load(gameDate || todayDate, sport);
    } catch (error: unknown) {
      showToast(error instanceof Error ? error.message : "送出失敗");
    }
    setSubmitting(false);
  };

  const getRecsForGame = (game: GameOdds) =>
    recs.filter((rec) => rec.game_odds_id === game.id);
  const sourceVariant = oddsSource === "database" ? "slate" : "blue";
  const sourceLabel =
    oddsSource === "database"
      ? "資料庫"
      : oddsSource === "sync"
        ? "同步結果"
        : "無資料";
  const activeDateValue = gameDate || todayDate;
  const activeDateLabel =
    activeDateValue === todayDate
      ? "今日"
      : activeDateValue === tomorrowDate
        ? "明日"
        : activeDateValue === yesterdayDate
          ? "昨日"
          : activeDateValue;
  const resultLabel = normalizedQuery
    ? `搜尋結果 ${filteredOdds.length} 場`
    : pageMode === "recommended"
      ? `目前顯示 ${filteredOdds.length} 場已推薦賽事`
      : `目前顯示 ${filteredOdds.length} 場盤口`;

  const controlStats: ReadonlyArray<{
    label: string;
    value: number;
    accent: string;
    labelColor: string;
  }> =
    pageMode === "markets"
      ? [
          {
            label: "未完賽",
            value: stats.scheduled,
            accent: "border-sky-200 bg-sky-50/72",
            labelColor: "text-sky-700/80",
          },
          {
            label: "盤口",
            value: stats.games,
            accent: "border-indigo-200 bg-indigo-50/72",
            labelColor: "text-indigo-700/80",
          },
          {
            label: "已推薦場",
            value: recommendedGamesCount,
            accent: "border-emerald-200 bg-emerald-50/72",
            labelColor: "text-emerald-700/80",
          },
          {
            label: "待送出",
            value: stats.cart,
            accent: "border-amber-200 bg-amber-50/72",
            labelColor: "text-amber-700/80",
          },
          {
            label: "已發布",
            value: stats.published,
            accent: "border-slate-200 bg-slate-50/88",
            labelColor: "text-slate-500",
          },
        ]
      : [
          {
            label: "推薦場",
            value: recommendedGamesCount,
            accent: "border-indigo-200 bg-indigo-50/72",
            labelColor: "text-indigo-700/80",
          },
          {
            label: "推薦總數",
            value: stats.saved,
            accent: "border-sky-200 bg-sky-50/72",
            labelColor: "text-sky-700/80",
          },
          {
            label: "草稿",
            value: stats.draft,
            accent: "border-amber-200 bg-amber-50/72",
            labelColor: "text-amber-700/80",
          },
          {
            label: "已發布",
            value: stats.published,
            accent: "border-emerald-200 bg-emerald-50/72",
            labelColor: "text-emerald-700/80",
          },
          {
            label: "完賽場",
            value: stats.final,
            accent: "border-slate-200 bg-slate-50/88",
            labelColor: "text-slate-500",
          },
        ];

  return (
    <div className="sb-theme">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">
            {pageMeta.title}
          </h1>
          <p className="text-xs text-slate-500">{pageMeta.description}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void load(gameDate || todayDate, sport)}
            className="btn-secondary inline-flex items-center gap-1.5 h-9 px-3 text-xs"
          >
            <RefreshCw size={14} />
            <span>重新整理</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSync()}
            disabled={syncing || sport === "all"}
            className="btn-primary inline-flex items-center gap-1.5 h-9 px-3 text-xs"
          >
            <Download size={14} />
            <span>{syncing ? "同步中..." : "同步盤口"}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSyncAll()}
            disabled={syncingAll}
            className="btn-primary inline-flex items-center gap-1.5 h-9 px-3 text-xs"
          >
            <ListChecks size={14} />
            <span>{syncingAll ? "全部同步中..." : "全部同步"}</span>
          </button>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="xl:sticky xl:top-4 xl:self-start">
          <AnalysisSidebarControls
            pageMode={pageMode}
            sport={sport}
            activeDateValue={activeDateValue}
            todayDate={todayDate}
            tomorrowDate={tomorrowDate}
            yesterdayDate={yesterdayDate}
            onSelectDate={(value) => void handleSelectDate(value)}
            onSelectSport={(value) => void handleSelectSport(value)}
          />
        </aside>

        <div
          className={`space-y-4 ${
            pageMode === "markets" ? "xl:pr-[344px] 2xl:pr-[360px]" : ""
          }`}
        >
          <section className="panel space-y-4 px-4 py-4">
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Badge variant="blue">{SPORT_FILTER_LABELS[sport]}</Badge>
              <Badge variant="blue">{activeDateLabel}</Badge>
              <Badge variant={sourceVariant}>{sourceLabel}</Badge>
              <Badge variant="slate">{resultLabel}</Badge>
            </div>

            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
              {controlStats.map((item) => (
                <div
                  key={item.label}
                  className={`rounded-2xl border px-3 py-2.5 ${item.accent}`}
                >
                  <p
                    className={`text-[11px] font-semibold uppercase tracking-[0.16em] ${item.labelColor}`}
                  >
                    {item.label}
                  </p>
                  <div className="mt-2 flex items-end justify-between gap-2">
                    <p className="text-2xl font-semibold text-slate-900">
                      {item.value}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <div className="mx-auto w-full max-w-xl">
              <label className="relative block">
                <Search
                  size={15}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  type="text"
                  className="input w-full pl-9"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={pageMeta.searchPlaceholder}
                />
              </label>
            </div>
          </section>

          <section className="space-y-3">
            {loading ? (
              <div className="panel px-4 py-16 text-center text-sm text-slate-500">
                載入中...
              </div>
            ) : filteredOdds.length === 0 ? (
              <div className="panel px-4 py-16 text-center">
                <p className="text-sm font-medium text-slate-600">
                  {normalizedQuery
                    ? "找不到符合搜尋的賽事"
                    : pageMode === "recommended"
                      ? pageMeta.emptyTitle
                      : expectedCount && expectedCount > 0
                        ? "資料庫尚無盤口"
                        : pageMeta.emptyTitle}
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  {normalizedQuery
                    ? "請調整搜尋條件，或切換運動與日期後再查看。"
                    : pageMode === "recommended"
                      ? "先在賽事分析頁建立推薦，這裡才會出現可管理的推薦單。"
                      : "可先按右上角同步盤口，或切換其他運動與日期。"}
                </p>
              </div>
            ) : (
              <div
                className={`grid gap-3 ${pageMode === "markets" ? "2xl:grid-cols-2" : ""}`}
              >
                {filteredOdds.map((game) => (
                  <GameMarketCard
                    key={game.id}
                    game={game}
                    recs={getRecsForGame(game)}
                    cartIds={cartIds}
                    viewMode={cardViewMode}
                    onTogglePick={toggleCartPick}
                    onAddCustom={addCustomCartItem}
                    onSaveRecommendation={handleSaveRecommendation}
                    onDelete={handleDelete}
                  />
                ))}
              </div>
            )}
          </section>

          {pageMode === "markets" ? (
            <aside className="mt-3 xl:mt-0 xl:fixed xl:right-8 xl:top-[104px] xl:z-20 xl:w-[320px] 2xl:w-[336px]">
              <RecommendationCart
                items={cartItems}
                submitting={submitting}
                publishAll={publishAll}
                oddsSource={oddsSource}
                onTogglePublishAll={togglePublishAll}
                onUpdate={updateCartItem}
                onRemove={removeCartItem}
                onClear={() => setCartItems([])}
                onSubmit={handleSubmitCart}
              />
            </aside>
          ) : null}
        </div>
      </div>

      <Toast message={toast} />
    </div>
  );
}
