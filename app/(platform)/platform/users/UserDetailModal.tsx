"use client";

import type { PlatformUserView } from "@/app/lib/types";

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("zh-TW");
  } catch {
    return iso;
  }
}

type Props = {
  user: PlatformUserView;
  onClose: () => void;
};

export default function UserDetailModal({ user, onClose }: Props) {
  const displayName = user.display_name || "(未命名)";
  const boundLabel =
    user.agent_line_id && user.agent_line_code
      ? `${user.agent_line_code} · ${user.agent_line_name}`
      : "—";

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="user-detail-title">
      <div
        className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm animate-fade-in"
        onClick={onClose}
      />
      <div className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-lg max-h-[90vh] overflow-y-auto -translate-x-1/2 -translate-y-1/2 rounded-lg border border-zinc-200 bg-white p-5 shadow-lg animate-scale-in sm:p-6">
        <div className="mb-4 flex items-start justify-between">
          <h2
            id="user-detail-title"
            className="text-base font-semibold text-zinc-900"
          >
            用戶詳情
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="close"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100"
          >
            ✕
          </button>
        </div>

        <div className="flex items-center gap-4 border-b border-zinc-200 pb-4">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-100 text-sm font-semibold text-zinc-500">
            {user.picture_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={user.picture_url}
                alt={displayName}
                className="h-full w-full object-cover"
              />
            ) : (
              <span>{displayName.slice(0, 1).toUpperCase()}</span>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium text-zinc-900">
              {displayName}
            </div>
            <div className="truncate font-mono text-[11px] text-zinc-500">
              {user.line_user_id}
            </div>
          </div>
          {user.enabled ? (
            <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-emerald-50 text-emerald-700 text-xs font-medium">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
              啟用
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-zinc-100 text-zinc-700 text-xs font-medium">
              <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
              停用
            </span>
          )}
        </div>

        <dl className="mt-4 grid grid-cols-1 gap-3 text-sm">
          <Row label="LINE User ID">
            <span className="font-mono text-xs text-zinc-900">
              {user.line_user_id}
            </span>
          </Row>
          <Row label="綁定代理線">
            {user.agent_line_id ? (
              <a
                href={`/platform/agent-lines`}
                className="text-zinc-900 hover:underline"
              >
                {boundLabel}
              </a>
            ) : (
              <span className="text-zinc-400">{boundLabel}</span>
            )}
          </Row>
          <Row label="綁定時間">
            <span className="font-mono text-xs text-zinc-700">
              {formatDateTime(user.bound_at)}
            </span>
          </Row>
          <Row label="建立時間">
            <span className="font-mono text-xs text-zinc-700">
              {formatDateTime(user.created_at)}
            </span>
          </Row>
          <Row label="最後更新">
            <span className="font-mono text-xs text-zinc-700">
              {formatDateTime(user.updated_at)}
            </span>
          </Row>
        </dl>

        <div className="mt-5 rounded-md border border-dashed border-zinc-300 bg-zinc-50 px-3 py-3 text-xs text-zinc-500">
          活動紀錄（規劃中）
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 items-center rounded-md bg-zinc-900 px-4 text-sm font-medium text-white hover:bg-zinc-800 transition-colors"
          >
            關閉
          </button>
        </div>
      </div>
    </div>
  );
}

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="shrink-0 text-xs font-medium text-zinc-500">{label}</dt>
      <dd className="min-w-0 flex-1 text-right">{children}</dd>
    </div>
  );
}
