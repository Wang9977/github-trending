import { useEffect, useState } from "react";
import { ArrowUpRight, Terminal } from "lucide-react";
import { snapshotPath } from "../shared/data";
import type { AcceptedBriefing } from "../shared/types";

export default function BriefingPage({ date, demo }: { date: string; demo: boolean }) {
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
    <header className="site-header"><div className="header-inner"><a className="brand" href="/"><span className="brand-icon"><Terminal size={22} /></span><strong>开源早报 · 推送档案</strong></a></div></header>
    <main className="page-shell briefing-page">
      <p className="eyebrow">保留发送时确定的项目、顺序及文案，不随网页摘要编辑改变</p>
      <h1>{data?.edition.date ?? (date || "最近一期")} <span>实际早报</span></h1>
      <div className="briefing-actions"><a href="/">返回今日精选</a><a href="/?tab=sent">最近已受理早报</a><label>选择日期<input type="date" aria-label="选择推送档案日期" value={date} onChange={(event) => {
        if (event.target.value) window.location.href = snapshotPath(event.target.value, "live", "sent");
      }} /></label></div>
      {error ? <div className="empty-state" role="alert"><h2>没有取得推送档案</h2><p>{error}</p><p>不会把当前榜单或失败请求冒充当时已受理的消息。</p><button type="button" onClick={() => setRetry((value) => value + 1)}>重新读取</button></div> :
        !data ? <p role="status">正在读取已受理的早报档案…</p> : <>
          <p className="edition-status">平台受理时间：{new Date(data.acceptedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false })}（北京时间）。不代表手机已读。</p>
          <h2>{data.edition.title}</h2>
          <div className="projects-grid">{data.edition.projects.map(({ project, text, previouslyPushed }) =>
            <article className="project-card briefing-project" key={project.name}>
              <h2><a href={project.url} target="_blank" rel="noreferrer">{project.name}<ArrowUpRight size={14} /></a></h2>
              <p className="project-context">当时原榜 #{project.rank}{previouslyPushed ? " · 近7日已推，再次上榜" : ""}</p>
              <p>{text}</p>
            </article>)}</div>
          <p><a className="fixed-link" href={snapshotPath(data.edition.date, "live", "all")}>查看该日完整榜单（摘要可能经过后续编辑）<ArrowUpRight size={13} /></a></p>
          <details className="source-details"><summary>查看实际推送原文</summary><pre>{data.edition.desp}</pre></details>
          <p className="schedule-note">历史早报不倒推补造；重复推荐判断仅使用功能启用后、已受理的推送档案。</p>
        </>}
    </main>
  </>;
}
