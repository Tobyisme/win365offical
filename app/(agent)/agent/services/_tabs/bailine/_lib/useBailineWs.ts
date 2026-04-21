"use client";

// Ported from the upstream bailine frontend's useBailineWs hook. Upstream
// connected to ws://<bailine>/ws/dashboard?token=<admin token>; here we hit
// `/api/agent/services/bailine/ws/dashboard` — same-origin to win369, upgraded
// and piped by the Go backend, which injects the upstream admin credentials
// and X-Agent-Scope during the handshake. The browser never sees a token,
// so we drop the `?token=…` query param entirely.
//
// Everything else (init snapshot, throttled table updates, session/timer
// merging, command ack toast state) is a faithful port.

import { useCallback, useEffect, useRef, useState } from "react";

import { useServicePrefix } from "@/app/lib/service-prefix";

import type {
  BacAccuracyMap,
  BacCommandAck,
  BacSession,
  BacTimerInfo,
  BacWsPrediction,
  BacWsTableState,
} from "./api";
import { bailineDashboardWsUrl } from "./api";

const RECONNECT_MS = 3000;
const THROTTLE_MS = 500;

interface WsEvent {
  type: string;
  data: unknown;
  timestamp: number;
}

export interface DashboardPrediction extends BacWsPrediction {
  ts: number;
  isCorrect: boolean | null;
}

export type WsCommand =
  | { action: "pause_session"; userId: string; sessionType?: string }
  | { action: "resume_session"; userId: string; sessionType?: string }
  | { action: "stop_session"; userId: string; sessionType?: string };

/** Normalize session from backend (handles both camelCase and snake_case). */
function normalizeSession(raw: Record<string, unknown>): BacSession {
  return {
    userId: (raw.userId ?? raw.user_id ?? "") as string,
    displayName: (raw.displayName ?? raw.display_name) as string | undefined,
    type: (raw.type ?? raw.sessionType ?? raw.session_type ?? "") as string,
    tableId: (raw.tableId ?? raw.table_id) as string | undefined,
    platform: raw.platform as string | undefined,
    startedAt: (raw.startedAt ?? raw.started_at ?? 0) as number,
    paused: (raw.paused ?? false) as boolean,
  };
}

export function useBailineWs() {
  const prefix = useServicePrefix("bailine");
  const [connected, setConnected] = useState(false);
  const [tables, setTables] = useState<Map<string, BacWsTableState>>(new Map());
  const [predictions, setPredictions] = useState<DashboardPrediction[]>([]);
  const [sessions, setSessions] = useState<BacSession[]>([]);
  const [accuracy, setAccuracy] = useState<BacAccuracyMap>({});
  const [timers, setTimers] = useState<Map<string, BacTimerInfo>>(new Map());
  const [lastAck, setLastAck] = useState<BacCommandAck | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const tablesBufferRef = useRef<Map<string, BacWsTableState>>(new Map());
  const throttleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  const flushTables = useCallback(() => {
    if (!mountedRef.current) return;
    setTables(new Map(tablesBufferRef.current));
    throttleRef.current = null;
  }, []);

  const sendCommand = useCallback((cmd: WsCommand) => {
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(cmd));
    }
  }, []);

  const connect = useCallback(() => {
    if (
      wsRef.current?.readyState === WebSocket.OPEN ||
      wsRef.current?.readyState === WebSocket.CONNECTING
    ) {
      return;
    }

    const url = bailineDashboardWsUrl(prefix);
    if (!url) return;

    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      if (mountedRef.current) setTimeout(connect, RECONNECT_MS);
      return;
    }
    wsRef.current = ws;

    ws.onopen = () => {
      if (mountedRef.current) setConnected(true);
    };

    ws.onclose = () => {
      wsRef.current = null;
      if (mountedRef.current) {
        setConnected(false);
        setTimeout(connect, RECONNECT_MS);
      }
    };

    ws.onerror = () => {
      ws.close();
    };

    ws.onmessage = (e) => {
      if (!mountedRef.current) return;
      try {
        const event = JSON.parse(e.data) as WsEvent;

        if (event.type === "init") {
          const initData = event.data as {
            tables?: BacWsTableState[];
            sessions?: Record<string, unknown>[];
            accuracies?: BacAccuracyMap;
          };
          if (Array.isArray(initData.tables)) {
            for (const state of initData.tables) {
              tablesBufferRef.current.set(state.table_id, state);
            }
            flushTables();
          }
          if (Array.isArray(initData.sessions)) {
            setSessions(initData.sessions.map(normalizeSession));
          }
          if (initData.accuracies) {
            setAccuracy(initData.accuracies);
          }
        }

        if (event.type === "table_state") {
          const payload = event.data as
            | { source?: string; tables?: BacWsTableState[] }
            | BacWsTableState[];
          const states = Array.isArray(payload)
            ? payload
            : (payload.tables ?? []);
          for (const state of states) {
            tablesBufferRef.current.set(state.table_id, state);
          }
          if (!throttleRef.current) {
            throttleRef.current = setTimeout(flushTables, THROTTLE_MS);
          }
        }

        if (event.type === "prediction") {
          const raw = event.data as Record<string, unknown>;
          const winnerMap: Record<number, string> = {
            1: "player",
            2: "banker",
            3: "tie",
          };
          const winnerNum = raw.winner as number;
          const winnerStr = winnerMap[winnerNum] ?? String(winnerNum);

          const predData = raw.prediction as
            | BacWsPrediction["prediction"]
            | undefined;
          const predLabel = predData?.predLabel ?? "";
          const predStr =
            typeof predLabel === "number"
              ? (winnerMap[predLabel] ?? String(predLabel))
              : predLabel;

          const pred: BacWsPrediction = {
            tableId: raw.tableId as string,
            tableName: raw.tableName as string,
            shoe: raw.shoe as number,
            round: raw.round as number,
            winner: winnerStr,
            winnerLabel: winnerStr,
            sessionType: (raw.sessionType as string) ?? "follow",
            prediction: predData
              ? { ...predData, predLabel: predStr }
              : {
                  predLabel: "",
                  strength: 0,
                  suggestion: "",
                  shoeType: "",
                  factors: {},
                },
            sessionCount: raw.sessionCount as number,
          };

          const entry: DashboardPrediction = {
            ...pred,
            ts: event.timestamp,
            isCorrect: winnerStr && predStr ? winnerStr === predStr : null,
          };
          setPredictions((prev) => [entry, ...prev].slice(0, 100));
        }

        if (event.type === "session_update") {
          const data = event.data as {
            action: string;
            userId?: string;
            user_id?: string;
            sessionType?: string;
            session_type?: string;
            tableId?: string;
            table_id?: string;
            platform?: string;
            startedAt?: number;
            started_at?: number;
            paused?: boolean;
            sessions?: Record<string, unknown>[];
          };
          const uid = data.userId ?? data.user_id ?? "";
          const dname =
            (data as Record<string, unknown>).displayName ??
            (data as Record<string, unknown>).display_name;
          if (Array.isArray(data.sessions) && uid) {
            const userSessions = data.sessions.map((s) =>
              normalizeSession({
                ...s,
                userId: uid,
                user_id: uid,
                displayName: dname,
              }),
            );
            setSessions((prev) => {
              const others = prev.filter((s) => s.userId !== uid);
              return [...others, ...userSessions];
            });
          } else if (Array.isArray(data.sessions)) {
            setSessions(data.sessions.map(normalizeSession));
          }
        }

        if (event.type === "timer_update") {
          const data = event.data as {
            action: "set" | "warning" | "expire" | "add_time";
            userId: string;
            expiresAt: number;
            totalHours: number;
            remaining: { hours: number; minutes: number };
          };
          const info: BacTimerInfo = {
            userId: data.userId,
            action: data.action,
            expiresAt: data.expiresAt,
            totalHours: data.totalHours,
            remaining: data.remaining,
            timestamp: event.timestamp,
          };
          setTimers((prev) => {
            const next = new Map(prev);
            if (data.action === "expire") {
              next.delete(data.userId);
            } else {
              next.set(data.userId, info);
            }
            return next;
          });
        }

        if (event.type === "command_ack") {
          const data = event.data as {
            action: string;
            userId: string;
            sessionType?: string;
            success: boolean;
          };
          setLastAck({
            action: data.action,
            userId: data.userId,
            sessionType: data.sessionType,
            success: data.success,
            timestamp: event.timestamp,
          });
        }
      } catch {
        // ignore malformed messages
      }
    };
  }, [flushTables, prefix]);

  useEffect(() => {
    mountedRef.current = true;
    connect();

    return () => {
      mountedRef.current = false;
      if (throttleRef.current) clearTimeout(throttleRef.current);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [connect]);

  return {
    connected,
    tables,
    predictions,
    sessions,
    accuracy,
    timers,
    lastAck,
    sendCommand,
  };
}
