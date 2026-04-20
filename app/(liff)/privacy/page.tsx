import Link from "next/link";

export const metadata = {
  title: "Win365 · 隱私權政策",
};

const LAST_UPDATED = "2026-04-18";

const sections = [
  {
    title: "1. 前言",
    body: [
      "本政策說明 Win365（以下簡稱「本平台」、「我們」）在您使用本服務時，如何蒐集、使用、保存與保護您的個人資料。請您於使用本服務前仔細閱讀本政策；一旦您開始使用本服務，即視為您已瞭解並同意本政策之全部內容。",
    ],
  },
  {
    title: "2. 我們蒐集的資料",
    body: [
      "為提供登入、代理綁定與服務跳轉等功能，我們會蒐集下列資料：",
    ],
    list: [
      "LINE 帳號資料：LINE 顯示名稱、頭像",
      "綁定關係：您歸屬的代理線、綁定時間",
      "服務使用紀錄：您進入過的合作平台與使用時間",
    ],
  },
  {
    title: "3. 資料使用方式",
    body: [
      "我們僅將您的資料用於下列用途：提供並維運本服務、驗證您對特定合作平台的使用權限、為您歸屬之代理線提供客戶服務、以及為維護系統安全所需之稽核紀錄。",
    ],
  },
  {
    title: "4. 第三方分享",
    body: [
      "當您主動點擊合作平台並選擇進入時，我們會將最低必要資訊（包含您的顯示名稱、頭像與代理線資訊）傳遞給該合作平台，以完成登入跳轉。此授權僅於跳轉當下短暫有效，不會被其他第三方利用。",
      "除上述情形、法律要求或配合司法調查外，我們不會向任何第三方揭露您的個人資料。",
    ],
  },
  {
    title: "5. 資料保留",
    body: [
      "我們僅在提供服務所必要之期間內保留您的資料。當您停止使用本服務或申請刪除帳戶後，我們將在合理期間內刪除或匿名化相關資料；惟為符合法規義務（如稽核、反詐騙）之紀錄，可能依法繼續保存。",
    ],
  },
  {
    title: "6. 登入狀態保存",
    body: [
      "本服務會在您的瀏覽器保存登入狀態，以避免您每次重新載入頁面都需再次登入。您可隨時透過瀏覽器設定清除相關資料，但清除後需要重新登入。",
    ],
  },
  {
    title: "7. 您的權利",
    body: [
      "依個人資料保護法（台灣）與其他適用法律，您享有下列權利：",
    ],
    list: [
      "查詢或請求閱覽您的個人資料",
      "請求製給複本",
      "請求補充或更正",
      "請求停止蒐集、處理或利用",
      "請求刪除",
    ],
    tail: "如需行使上述權利，請透過下方聯絡資訊與我們聯繫。",
  },
  {
    title: "8. 資料安全",
    body: [
      "我們採取合理之技術與管理措施保護您的資料，包括全站加密傳輸與嚴格的存取權限控管。但請您理解，網路環境無絕對安全，我們無法保證資料於傳輸與儲存過程永遠不被入侵。",
    ],
  },
  {
    title: "9. 未成年人",
    body: [
      "本服務非為未滿 18 歲之使用者設計。若您未滿 18 歲，請勿使用本服務；若我們知悉您為未成年人，將刪除相關資料。",
    ],
  },
  {
    title: "10. 政策變更",
    body: [
      "本政策可能隨服務功能或法規要求而更新。重大變更將透過本頁面公告或以適當方式通知。更新後之政策將自公告日起生效，如您不同意新版政策，請停止使用本服務。",
    ],
  },
];

export default function PrivacyPage() {
  return (
    <div className="mx-auto w-full max-w-[760px] px-4 sm:px-6 py-8 sm:py-12">
      <header className="pb-6 border-b border-[var(--border)]">
        <p className="text-[10px] sm:text-xs font-bold tracking-[0.3em] text-accent">
          PRIVACY POLICY
        </p>
        <h1 className="mt-2 text-2xl sm:text-3xl font-black text-foreground">
          隱私權政策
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
            {s.tail && (
              <p className="mt-2 text-sm leading-relaxed text-muted">
                {s.tail}
              </p>
            )}
          </section>
        ))}
      </div>

      <footer className="mt-10 pt-6 border-t border-[var(--border)] flex items-center justify-between text-xs">
        <Link
          href="/terms"
          className="font-bold text-accent hover:text-accent-2 transition-colors"
        >
          閱讀服務條款 →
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
