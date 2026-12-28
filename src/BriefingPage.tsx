import { useEffect, useState } from "react";
import { ArrowUpRight, Terminal } from "lucide-react";
import { snapshotPath } from "../shared/data";
import type { AcceptedBriefing } from "../shared/types";
import { translator } from "../shared/locale";
import LocaleSwitch from "./LocaleSwitch";
import type { LocaleControl } from "./LocaleSwitch";

export default function BriefingPage({ date, demo, locale, onLocaleChange, preferenceNotice }: { date: string; demo: boolean; preferenceNotice: string } & LocaleControl) {
  const t = translator(locale);
  const [data, setData] = useState<AcceptedBriefing | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setData(null); setError("");
    if (demo) {
      setError("演示模式没有真实推送档案。");
      return () => controller.abort();
    }
    fetch(`/api/briefings${date ? `?date=${date}` : ""}`, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) {
        const body: { error?: string } = await response.json();
        throw new Error(body.error ?? `档案读取失败（HTTP ${response.status}）`);
      }
      return response.json() as Promise<AcceptedBriefing>;
    }).then(setData).catch((failure: unknown) => {
      if (controller.signal.aborted) return;
      console.error("briefing_request_failed", failure);
      setError(failure instanceof Error ? failure.message : "推送档案读取失败");
    });
    return () => controller.abort();
  }, [date, demo, retry]);

  return <>
    <header className="site-header"><div className="header-inner"><a className="brand" href="/"><span className="brand-icon"><Terminal size={22} /></span><strong>{t("开源早报 · 推送档案", "Open Source Daily · Archive")}</strong></a><LocaleSwitch locale={locale} onLocaleChange={onLocaleChange} /></div></header>
    <main className="page-shell briefing-page">
      {preferenceNotice && <p className="inline-warning" role="status">{preferenceNotice}</p>}
      <p className="eyebrow">{t("保留发送时确定的项目、顺序及文案，不随网页摘要编辑改变", "Projects, order and wording are preserved as sent, even if the website summaries change.")}</p>
      <h1>{data?.edition.date ?? (date || t("最近一期", "Latest"))} <span>{t("实际早报", "Sent briefing")}</span></h1>
      <div className="briefing-actions"><a href="/">{t("返回今日精选", "Back to highlights")}</a><a href="/?tab=sent">{t("最近已受理早报", "Latest accepted briefing")}</a><label>{t("选择日期", "Select date")}<input type="date" aria-label={t("选择推送档案日期", "Select briefing date")} value={date} onChange={(event) => {
        if (event.target.value) window.location.href = snapshotPath(event.target.value, "live", "sent");
      }} /></label></div>
      {error ? <div className="empty-state" role="alert"><h2>{t("没有取得推送档案", "Briefing unavailable")}</h2><p>{t(error, demo ? "The demo does not include real briefings." : "The requested archived briefing could not be loaded.")}</p><p>{t("不会把当前榜单或失败请求冒充当时已受理的消息。", "Current rankings and failed deliveries are not substituted for accepted briefings.")}</p><button type="button" onClick={() => setRetry((value) => value + 1)}>{t("重新读取", "Try again")}</button></div> :
        !data ? <p role="status">{t("正在读取已受理的早报档案…", "Loading the accepted briefing…")}</p> : <>
          <p className="edition-status">{t("平台受理时间：", "Accepted by provider: ")}{new Date(data.acceptedAt).toLocaleString(locale, { timeZone: "Asia/Shanghai", hour12: false })}{t("（北京时间）。不代表手机已读。", " (Beijing time). Not a read receipt.")}</p>
          <h2 lang="zh-CN">{data.edition.title}</h2>
          {data.edition.projects.length < data.edition.projectCount && <p className="schedule-note">
            {t(`全榜 ${data.edition.projectCount} 个 · 当期实际推送 ${data.edition.projects.length} 个`, `${data.edition.projectCount} in the full rankings · ${data.edition.projects.length} sent in this briefing`)}
          </p>}
          <div className="projects-grid">{data.edition.projects.map(({ project, text, previouslyPushed }) =>
            <article className="project-card briefing-project" key={project.name}>
              <h2><a href={project.url} target="_blank" rel="noreferrer">{project.name}<ArrowUpRight size={14} /></a></h2>
              <p className="project-context">{t("当时原榜", "Original rank")} #{project.rank}{previouslyPushed ? t(" · 近7日已推，再次上榜", " · Listed again; sent in the last seven days") : ""}</p>
              <p lang="zh-CN">{text}</p>
            </article>)}</div>
          <p><a className="fixed-link" href={snapshotPath(data.edition.date, "live", "all")}>{t("查看该日完整榜单（摘要可能经过后续编辑）", "View the full rankings for this date (summaries may have changed)")}<ArrowUpRight size={13} /></a></p>
          <details className="source-details"><summary>{t("查看实际推送原文", "View the original message (Chinese)")}</summary><pre lang="zh-CN">{data.edition.desp}</pre></details>
          <p className="schedule-note">{t("历史早报不补造；旧版早报只推精选，档案保留当时实际发送的项目。", "Missing briefings are not recreated. Older editions that sent highlights retain only the projects originally sent.")}</p>
        </>}
    </main>
  </>;
}
