"use client";

// Markets analysis tab — wraps the shared AnalysisTab port in "markets"
// mode. Upstream splits the same component across two pages via a
// `pageMode` prop; we mirror that split so both routes land on the same
// 1400-line port without duplication.

import AnalysisTab from "./_AnalysisTab";

export default function SportbotAnalysis() {
  return <AnalysisTab pageMode="markets" />;
}
