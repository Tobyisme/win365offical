"use client";

// Recommended picks tab — same AnalysisTab port as analysis.tsx, but in
// "recommended" mode. See _AnalysisTab.tsx for the shared implementation
// and analysis.tsx for the sibling entrypoint.

import AnalysisTab from "./_AnalysisTab";

export default function SportbotRecommended() {
  return <AnalysisTab pageMode="recommended" />;
}
