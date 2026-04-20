// Drop-in replacements for the subset of lucide-react icons used by the
// ported sportbot admin tabs. win369 does not depend on lucide-react, so
// instead of rewriting every call site we re-export inline SVG components
// that share the lucide signature (`size`, `className`, etc.) and match the
// same 24x24 stroke path geometry as upstream.
//
// Only icons actually imported by the ported tabs live here. Keeping this
// file at the tab-group level means other services can evolve their own
// icon sets without colliding.

import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & {
  size?: number | string;
};

function Base({
  size = 24,
  children,
  strokeWidth = 2,
  ...rest
}: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  );
}

export function Check(p: IconProps) {
  return (
    <Base {...p}>
      <path d="M20 6 9 17l-5-5" />
    </Base>
  );
}

export function ChevronDown(p: IconProps) {
  return (
    <Base {...p}>
      <path d="m6 9 6 6 6-6" />
    </Base>
  );
}

export function ChevronUp(p: IconProps) {
  return (
    <Base {...p}>
      <path d="m18 15-6-6-6 6" />
    </Base>
  );
}

export function Copy(p: IconProps) {
  return (
    <Base {...p}>
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </Base>
  );
}

export function Download(p: IconProps) {
  return (
    <Base {...p}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" x2="12" y1="15" y2="3" />
    </Base>
  );
}

export function ListChecks(p: IconProps) {
  return (
    <Base {...p}>
      <path d="m3 17 2 2 4-4" />
      <path d="m3 7 2 2 4-4" />
      <path d="M13 6h8" />
      <path d="M13 12h8" />
      <path d="M13 18h8" />
    </Base>
  );
}

export function Pencil(p: IconProps) {
  return (
    <Base {...p}>
      <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
      <path d="m15 5 4 4" />
    </Base>
  );
}

export function Plus(p: IconProps) {
  return (
    <Base {...p}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </Base>
  );
}

export function Power(p: IconProps) {
  return (
    <Base {...p}>
      <path d="M12 2v10" />
      <path d="M18.4 6.6a9 9 0 1 1-12.77.04" />
    </Base>
  );
}

export function PowerOff(p: IconProps) {
  return (
    <Base {...p}>
      <path d="M18.36 6.64a9 9 0 0 1 1.923 9.36" />
      <path d="M2 2l20 20" />
      <path d="M12 2v4" />
      <path d="M3.873 7.523A9 9 0 0 0 16 20.47" />
    </Base>
  );
}

export function RefreshCw(p: IconProps) {
  return (
    <Base {...p}>
      <path d="M3 12a9 9 0 0 1 15.5-6.36L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-15.5 6.36L3 16" />
      <path d="M3 21v-5h5" />
    </Base>
  );
}

export function RotateCcw(p: IconProps) {
  return (
    <Base {...p}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </Base>
  );
}

export function Save(p: IconProps) {
  return (
    <Base {...p}>
      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
      <polyline points="17 21 17 13 7 13 7 21" />
      <polyline points="7 3 7 8 15 8" />
    </Base>
  );
}

export function Search(p: IconProps) {
  return (
    <Base {...p}>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </Base>
  );
}

export function Trash2(p: IconProps) {
  return (
    <Base {...p}>
      <path d="M3 6h18" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <line x1="10" x2="10" y1="11" y2="17" />
      <line x1="14" x2="14" y1="11" y2="17" />
    </Base>
  );
}

export function X(p: IconProps) {
  return (
    <Base {...p}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </Base>
  );
}
