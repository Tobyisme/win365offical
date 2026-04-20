import Link from "next/link";

export const metadata = {
  title: "Win365 · 服務條款",
};

const LAST_UPDATED = "2026-04-18";

const sections = [
  {
    title: "1. 條款範圍",
    body: [
      "本服務條款（以下簡稱「本條款」）適用於您與 Win365（以下簡稱「本平台」、「我們」）間，因使用本平台所提供之服務（以下簡稱「本服務」）所發生之一切法律關係。一旦您開始使用本服務，即視為您已閱讀、瞭解並同意接受本條款之全部內容。",
    ],
  },
  {
    title: "2. 服務說明",
    body: [
      "本服務為線上遊戲平台的集合入口（Hub），本身不直接提供遊戲、博弈或金流服務。實際遊戲、儲值與出金均由各合作平台獨立提供與管理，您與該等合作平台之權利義務關係應另依該平台之條款辦理。",
    ],
  },
  {
    title: "3. 使用資格",
    body: [
      "使用本服務，您聲明並保證：",
    ],
    list: [
      "已年滿 18 歲或您所在司法管轄區之法定成年年齡",
      "具有完全之行為能力並能獨立承擔法律責任",
      "並未因本服務遭本平台或任一合作平台終止使用權",
      "您所在之國家／地區未禁止您參與相關遊戲活動",
    ],
  },
  {
    title: "4. 帳戶與 LINE 授權",
    body: [
      "本服務透過 LINE 帳號作為身份識別基礎。您授權本平台取得 LINE User ID、顯示名稱與頭像，並將其用於登入識別與代理線綁定。您有義務妥善保管您的 LINE 帳號；因您個人保管不慎導致帳號被他人使用所生之損害，由您自行負責。",
      "每位使用者僅能綁定一條代理線，綁定後不可變更。如有特殊情形需要調整，請聯絡客服評估。",
    ],
  },
  {
    title: "5. 使用者義務",
    body: [
      "您於使用本服務時，應遵守中華民國法律及當地法律，並不得從事下列行為：",
    ],
    list: [
      "利用本服務從事任何違法或違反善良風俗之活動",
      "以任何方式偽造、假冒他人身份或提供不實資訊",
      "利用自動化工具、爬蟲、逆向工程等手段存取本服務",
      "干擾、破壞本服務之運作或試圖規避安全機制",
      "未經授權存取本平台或任一合作平台之系統或資料",
      "利用本服務進行詐騙、洗錢或其他不法金流活動",
    ],
  },
  {
    title: "6. 合作平台之獨立性",
    body: [
      "本平台僅提供單一登入與身份驗證之技術支援，不參與合作平台之營運決策、遊戲結果、賠率計算或金流處理。您因使用任一合作平台所生之糾紛（包括但不限於服務品質、資金安全、遊戲結果），應直接與該合作平台協商處理，本平台不就該等糾紛承擔任何責任。",
    ],
  },
  {
    title: "7. 智慧財產權",
    body: [
      "本服務所使用之所有商標、標誌、介面設計、程式碼、文件與其他內容，均為本平台或其授權人所有並受相關法律保護。未經書面授權，您不得以任何方式重製、散布、公開傳輸、改作或以其他方式利用。",
    ],
  },
  {
    title: "8. 免責聲明",
    body: [
      "本服務係「依其現狀」及「現有可用性」提供。在法律允許之最大範圍內，本平台不對本服務之可用性、不中斷、無錯誤、絕對安全或適合特定用途作任何明示或默示保證。",
      "對於因不可抗力、網路中斷、第三方服務失效、合作平台停擺等非本平台所能控制之事由所致之損害，本平台不承擔責任。",
    ],
  },
  {
    title: "9. 服務變更、中斷與終止",
    body: [
      "本平台得隨時新增、修改、暫停或終止本服務之全部或一部，無須事先通知您。若您違反本條款，本平台有權立即暫停或終止您使用本服務之權利，並保留依法追訴之權利。",
    ],
  },
  {
    title: "10. 條款修訂",
    body: [
      "本條款可能因業務或法規調整而隨時修訂。修訂後之條款將於本頁面公告並自公告日起生效。若您不同意變更後之條款，請停止使用本服務；您於變更後繼續使用本服務，即視為同意修訂後之條款。",
    ],
  },
  {
    title: "11. 準據法與管轄法院",
    body: [
      "本條款之解釋及適用以中華民國法律為準據法。因本條款所生之一切爭議，雙方合意以臺灣臺北地方法院為第一審管轄法院；但不排除消費者依消費者保護法所享之法律權利。",
    ],
  },
];

export default function TermsPage() {
  return (
    <div className="mx-auto w-full max-w-[760px] px-4 sm:px-6 py-8 sm:py-12">
      <header className="pb-6 border-b border-[var(--border)]">
        <p className="text-[10px] sm:text-xs font-bold tracking-[0.3em] text-accent">
          TERMS OF SERVICE
        </p>
        <h1 className="mt-2 text-2xl sm:text-3xl font-black text-foreground">
          服務條款
        </h1>
        <p className="mt-3 text-xs text-muted">
          最後更新：{LAST_UPDATED}
        </p>
      </header>

      <div className="mt-6 space-y-6 sm:space-y-8">
        {sections.map((s) => (
          <section key={s.title}>
            <h2 className="text-base sm:text-lg font-bold text-foreground">
              {s.title}
            </h2>
            {s.body?.map((p, i) => (
              <p
                key={i}
                className="mt-2 text-sm leading-relaxed text-muted"
              >
                {p}
              </p>
            ))}
            {s.list && (
              <ul className="mt-2 space-y-1.5 pl-5 text-sm leading-relaxed text-muted [&>li]:list-disc [&>li]:marker:text-muted-2">
                {s.list.map((it, i) => (
                  <li key={i}>{it}</li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>

      <footer className="mt-10 pt-6 border-t border-[var(--border)] flex items-center justify-between text-xs">
        <Link
          href="/privacy"
          className="font-bold text-accent hover:text-accent-2 transition-colors"
        >
          閱讀隱私權政策 →
        </Link>
        <Link
          href="/me"
          className="text-muted hover:text-foreground transition-colors"
        >
          返回個人頁
        </Link>
      </footer>
    </div>
  );
}
