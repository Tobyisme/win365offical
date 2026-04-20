import PwaInstallGuide from "../components/PwaInstallGuide";

const steps = [
  {
    title: "LINE 登入",
    desc: "點擊首頁的「登入 LINE」，完成一次性授權即可進入平台。",
  },
  {
    title: "綁定代理",
    desc: "輸入代理邀請碼（或透過邀請連結自動綁定），完成代理線歸屬。",
  },
  {
    title: "開始遊戲",
    desc: "回到主頁點擊任一平台，將自動導向已登入狀態的遊戲頁面。",
  },
];

const faqs = [
  {
    q: "進入平台後還要再登入嗎？",
    a: "不用。從 Win365 跳轉過去的連結已經帶有授權資訊，平台會直接為你建立登入狀態。",
  },
  {
    q: "綁定的代理可以更改嗎？",
    a: "代理線綁定後不可變更。若確實需要調整，請聯絡客服協助處理。",
  },
  {
    q: "授權連結有效多久？",
    a: "跳轉用的授權連結有效期為 5 分鐘，僅用於進入平台那一瞬間，之後由各平台自己維持登入狀態。",
  },
];

export default function AboutPage() {
  return (
    <div className="mx-auto w-full max-w-[720px] px-4 sm:px-6 py-8 sm:py-10">
      {/* Hero */}
      <section className="text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/logo-full.png"
          alt="Win365"
          className="mx-auto h-14 sm:h-16 w-auto object-contain"
        />
        <h1 className="mt-4 text-2xl sm:text-3xl font-black text-foreground">
          一個入口，連通所有合作平台
        </h1>
        <p className="mt-3 text-sm sm:text-base leading-relaxed text-muted">
          用 LINE 登入一次，後續所有合作平台都能一鍵進入。
        </p>
      </section>

      {/* Steps */}
      <section className="mt-10 sm:mt-12">
        <p className="text-[10px] font-bold tracking-[0.2em] text-muted mb-2">
          開始使用
        </p>
        <h2 className="text-lg sm:text-xl font-black text-foreground mb-5">
          三步驟入場
        </h2>
        <ol className="space-y-3">
          {steps.map((s, i) => (
            <li
              key={s.title}
              className="flex gap-3 rounded-2xl bg-surface p-4 shadow-[0_1px_0_rgba(255,255,255,0.04)_inset,0_8px_24px_-12px_rgba(0,0,0,0.4)]"
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-white text-sm font-black">
                {i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-foreground">
                  {s.title}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  {s.desc}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* PWA install */}
      <PwaInstallGuide />

      {/* FAQ */}
      <section className="mt-10 sm:mt-12">
        <p className="text-[10px] font-bold tracking-[0.2em] text-muted mb-2">
          常見問題
        </p>
        <h2 className="text-lg sm:text-xl font-black text-foreground mb-5">
          FAQ
        </h2>
        <div className="space-y-2">
          {faqs.map((f) => (
            <details
              key={f.q}
              className="group rounded-2xl bg-surface px-4 py-3 shadow-[0_1px_0_rgba(255,255,255,0.04)_inset,0_8px_24px_-12px_rgba(0,0,0,0.4)]"
            >
              <summary className="flex cursor-pointer items-center justify-between gap-3 text-sm font-bold text-foreground">
                {f.q}
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180"
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </summary>
              <p className="mt-2 text-xs leading-relaxed text-muted">
                {f.a}
              </p>
            </details>
          ))}
        </div>
      </section>

    </div>
  );
}
