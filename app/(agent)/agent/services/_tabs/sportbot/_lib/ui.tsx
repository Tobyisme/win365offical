"use client";

// Shared light-palette UI primitives for the ported sportbot admin tabs.
// The upstream frontend relies on a handful of global utility classes
// (.panel, .input, .btn-primary, .btn-secondary) plus Badge/Card/Toast
// components. win369 intentionally does NOT ship those globals — its base
// palette is dark and would clash. So we re-implement them here, scoped to
// the sportbot tab tree, so the ported components can be copied almost
// verbatim from upstream without per-class rewriting.
//
// Keep the palette aligned with upstream sportbot (slate) rather than
// win369's dark brand — these tabs live inside an admin frame that already
// restyles the surrounding chrome, and matching upstream colours keeps the
// diff manageable when re-porting future changes.

import type { ReactNode } from "react";

// Class-name constants — use where the upstream JSX had `className="input"`
// / `className="btn-primary"` / `className="btn-secondary"`.
export const INPUT_CLASS =
  "h-10 w-full rounded-xl border border-slate-200 bg-white/90 px-3 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-300 focus:border-transparent disabled:bg-slate-50 disabled:text-slate-400";

export const BTN_PRIMARY =
  "inline-flex items-center justify-center h-10 px-4 rounded-xl bg-slate-800 text-white text-sm font-semibold hover:bg-slate-900 disabled:opacity-50 disabled:cursor-not-allowed";

export const BTN_SECONDARY =
  "inline-flex items-center justify-center h-10 px-4 rounded-xl border border-slate-200 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 hover:border-slate-300 disabled:opacity-50 disabled:cursor-not-allowed";

export const PANEL_CLASS =
  "rounded-2xl border border-slate-200 bg-white/75 shadow-[0_24px_60px_-38px_rgba(15,23,42,0.15)]";

// Badge — mirrors upstream ui/Badge.tsx variants.
const BADGE_VARIANTS = {
  green: "border border-emerald-200/80 bg-emerald-50/75 text-emerald-700",
  red: "border border-rose-200/80 bg-rose-50/75 text-rose-700",
  yellow: "border border-amber-200/80 bg-amber-50/75 text-amber-700",
  blue: "border border-sky-200/80 bg-sky-50/75 text-sky-700",
  slate: "border border-slate-200 bg-slate-100/80 text-slate-700",
} as const;

export type BadgeVariant = keyof typeof BADGE_VARIANTS;

export function Badge({
  variant,
  className,
  children,
}: {
  variant: BadgeVariant;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tracking-[0.02em] ${BADGE_VARIANTS[variant]} ${className ?? ""}`}
    >
      {children}
    </span>
  );
}

// Card — panel wrapper with title/description/action.
export function Card({
  title,
  description,
  action,
  className,
  contentClassName,
  children,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
  contentClassName?: string;
  children: ReactNode;
}) {
  return (
    <section className={`${PANEL_CLASS} ${className ?? ""}`}>
      <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-4 py-3 sm:px-5">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold tracking-[0.02em] text-slate-900">
            {title}
          </h2>
          {description ? (
            <p className="text-xs leading-5 text-slate-500">{description}</p>
          ) : null}
        </div>
        {action}
      </div>
      <div className={`px-4 py-4 sm:px-5 ${contentClassName ?? ""}`}>
        {children}
      </div>
    </section>
  );
}

// Toast — fixed bottom-right ephemeral notification.
export function Toast({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div className="fixed bottom-5 right-5 z-50 rounded-xl border border-emerald-200 bg-slate-50/96 px-4 py-3 text-sm font-medium text-emerald-700 shadow-[0_24px_60px_-34px_rgba(5,150,105,0.18)] backdrop-blur">
      {message}
    </div>
  );
}
