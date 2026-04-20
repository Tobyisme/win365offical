"use client";

import { useState } from "react";

type MessageTemplate = {
  id: string;
  title: string;
  body: string;
};

type MessageHistoryEntry = {
  id: string;
  title: string;
  audience: string;
  sentAt: string;
  recipients: number;
};

const MESSAGE_TEMPLATES: MessageTemplate[] = [
  {
    id: "TPL-1",
    title: "歡迎訊息",
    body: "嗨 {nickname}，歡迎加入本代理線！點擊下方連結開始使用您的專屬工具。",
  },
  {
    id: "TPL-2",
    title: "新服務上線",
    body: "好消息！新服務正式上線，您的帳號已自動獲得體驗資格，立即試用。",
  },
  {
    id: "TPL-3",
    title: "活動通知",
    body: "本週限定：連續登入 3 日即可解鎖專屬分析報表，千萬別錯過。",
  },
  {
    id: "TPL-4",
    title: "召回訊息",
    body: "嗨 {nickname}，我們已經 7 天沒見到您了，最新的資料已為您整理好。",
  },
];

const MESSAGE_HISTORY: MessageHistoryEntry[] = [
  {
    id: "MSG-501",
    title: "四月週報",
    audience: "全部用戶",
    sentAt: "2026-04-15 10:00",
    recipients: 12,
  },
  {
    id: "MSG-500",
    title: "新服務上線",
    audience: "指定服務用戶",
    sentAt: "2026-04-12 14:20",
    recipients: 8,
  },
  {
    id: "MSG-499",
    title: "召回訊息",
    audience: "最近啟動 > 7 天",
    sentAt: "2026-04-08 09:30",
    recipients: 4,
  },
  {
    id: "MSG-498",
    title: "活動通知",
    audience: "全部用戶",
    sentAt: "2026-04-03 11:10",
    recipients: 12,
  },
  {
    id: "MSG-497",
    title: "歡迎訊息",
    audience: "自訂標籤: 新用戶",
    sentAt: "2026-04-01 08:55",
    recipients: 3,
  },
];

const AUDIENCE_OPTIONS = [
  { value: "all", label: "全部用戶" },
  { value: "recent", label: "最近啟動 (7 天內)" },
  { value: "service", label: "指定服務用戶" },
  { value: "tag", label: "自訂標籤" },
];

export default function AgentMessagesPage() {
  const [templateId, setTemplateId] = useState<string>(MESSAGE_TEMPLATES[0].id);
  const [title, setTitle] = useState(MESSAGE_TEMPLATES[0].title);
  const [body, setBody] = useState(MESSAGE_TEMPLATES[0].body);
  const [audience, setAudience] = useState<string>("all");

  const pickTemplate = (id: string) => {
    const tpl = MESSAGE_TEMPLATES.find((t) => t.id === id);
    if (!tpl) return;
    setTemplateId(id);
    setTitle(tpl.title);
    setBody(tpl.body);
  };

  return (
    <div className="space-y-5">
      <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        LINE Messaging API 尚未接入，此頁為預覽
      </div>

      <header>
        <h1 className="text-xl font-semibold text-zinc-900 sm:text-2xl">訊息發送</h1>
        <p className="text-xs text-zinc-600 sm:text-sm">
          透過 LINE 官方帳號群發訊息給本代理線底下的用戶
        </p>
      </header>

      <section className="grid gap-4 lg:grid-cols-[280px_1fr]">
        {/* Templates */}
        <div className="rounded-lg border border-zinc-200 bg-white">
          <div className="border-b border-zinc-200 px-4 py-3">
            <h2 className="text-sm font-semibold text-zinc-900">訊息範本</h2>
            <p className="text-[11px] text-zinc-500">點選載入到編輯器</p>
          </div>
          <ul className="divide-y divide-zinc-200">
            {MESSAGE_TEMPLATES.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => pickTemplate(t.id)}
                  className={[
                    "w-full text-left px-4 py-3 text-sm transition-colors",
                    templateId === t.id
                      ? "bg-zinc-100 text-zinc-900"
                      : "text-zinc-700 hover:bg-zinc-50",
                  ].join(" ")}
                >
                  <div className="font-medium text-zinc-900">{t.title}</div>
                  <div className="mt-0.5 line-clamp-2 text-[11px] text-zinc-500">
                    {t.body}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </div>

        {/* Editor */}
        <div className="space-y-4">
          <div className="rounded-lg border border-zinc-200 bg-white p-4 sm:p-5">
            <div className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-700">
                  標題
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full h-10 rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent sm:h-9"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-700">
                  內文
                </label>
                <textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={6}
                  className="w-full resize-y rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
                />
                <p className="mt-1 text-[11px] text-zinc-500">
                  可使用 {"{nickname}"} 帶入用戶暱稱
                </p>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-700">
                  目標篩選
                </label>
                <div className="flex flex-wrap gap-2">
                  {AUDIENCE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setAudience(opt.value)}
                      className={[
                        "inline-flex items-center justify-center gap-2 h-10 px-3 rounded-md border text-sm font-medium transition-colors sm:h-8 sm:text-xs",
                        audience === opt.value
                          ? "border-zinc-900 bg-zinc-900 text-white"
                          : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100",
                      ].join(" ")}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-5 flex flex-col gap-3 border-t border-zinc-200 pt-5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <div className="text-xs text-zinc-600">
                將發送至：
                <span className="ml-1 font-medium text-zinc-900">
                  {AUDIENCE_OPTIONS.find((o) => o.value === audience)?.label ??
                    "全部用戶"}
                </span>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled
                  className="inline-flex flex-1 items-center justify-center gap-2 h-10 px-4 rounded-md border border-zinc-200 bg-white text-sm font-medium text-zinc-400 cursor-not-allowed sm:h-9 sm:flex-none"
                >
                  排程
                </button>
                <button
                  type="button"
                  disabled
                  className="inline-flex flex-1 items-center justify-center gap-2 h-10 px-4 rounded-md bg-zinc-300 text-white text-sm font-medium cursor-not-allowed sm:h-9 sm:flex-none"
                >
                  立即發送
                </button>
              </div>
            </div>
          </div>

          {/* Preview */}
          <div className="rounded-lg border border-zinc-200 bg-white p-4 sm:p-5">
            <h3 className="mb-3 text-sm font-semibold text-zinc-900">
              LINE 預覽
            </h3>
            <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 sm:p-4">
              <div className="flex items-start gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500 text-xs font-semibold text-white">
                  LINE
                </span>
                <div className="flex-1 min-w-0">
                  <div className="mb-1 text-xs text-zinc-500">
                    代理線 官方帳號
                  </div>
                  <div className="max-w-sm rounded-lg rounded-tl-sm border border-zinc-200 bg-white px-4 py-2.5 text-sm text-zinc-900 shadow-sm">
                    <div className="mb-1 font-semibold">
                      {title || "(無標題)"}
                    </div>
                    <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-zinc-700">
                      {body || "(無內容)"}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* History */}
      <section className="rounded-lg border border-zinc-200 bg-white">
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 sm:px-5">
          <h2 className="text-sm font-semibold text-zinc-900">最近發送紀錄</h2>
          <span className="text-[11px] text-zinc-500">最新 5 則（預覽資料）</span>
        </div>
        <ul className="divide-y divide-zinc-200">
          {MESSAGE_HISTORY.map((h) => (
            <li
              key={h.id}
              className="flex items-start justify-between gap-3 px-4 py-3 text-sm hover:bg-zinc-50 sm:items-center sm:px-5"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-zinc-900">
                  {h.title}
                </div>
                <div className="text-[11px] text-zinc-500">
                  {h.audience} · 送達 {h.recipients} 人
                </div>
              </div>
              <div className="shrink-0 text-right text-[11px] text-zinc-500">{h.sentAt}</div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
