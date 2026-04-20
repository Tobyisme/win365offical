import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Dynamically-generated Open Graph / Twitter card image for the LIFF surface.
// Covers every page under /(liff) via Next.js segment inheritance — LINE,
// iMessage, Messenger, X, Slack etc. pull this when a Win365 link is shared.

export const alt = "Win365 － 遊戲分析服務平台";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function Image() {
  const logo = await readFile(join(process.cwd(), "public/logo-full.png"));
  const logoSrc = `data:image/png;base64,${logo.toString("base64")}`;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background:
            "radial-gradient(circle at 25% 20%, rgba(193,26,43,0.22), transparent 55%), radial-gradient(circle at 80% 85%, rgba(55,102,212,0.18), transparent 55%), #0D1220",
          fontFamily: "system-ui, -apple-system, sans-serif",
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logoSrc} width="720" alt="" style={{ display: "block" }} />
        <div
          style={{
            marginTop: 48,
            fontSize: 44,
            fontWeight: 700,
            color: "#E7EAF2",
            letterSpacing: 6,
          }}
        >
          遊戲分析服務平台
        </div>
        <div
          style={{
            marginTop: 20,
            fontSize: 24,
            color: "#8B93A7",
            letterSpacing: 3,
          }}
        >
          一個入口，連通所有合作平台
        </div>
      </div>
    ),
    { ...size },
  );
}
