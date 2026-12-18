import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight, AlertCircle, CalendarDays, ChevronDown, Clock3, Copy,
  GitBranch, GitFork, Globe2, RefreshCw, Search, Star, Terminal, X,
} from "lucide-react";
import { SITE_URL, SOURCE_PAGE, filterRepositories, isStale, nextUpdate, snapshotPath } from "../shared/data";
import { readView, readingStatus } from "../shared/view";
import type { Repository, TrendingResponse } from "../shared/types";

const languageColors: Record<string, string> = {
  TypeScript: "#3178c6", JavaScript: "#b79800", Python: "#3572a5",
  Rust: "#c56d45", Go: "#00859b", Java: "#b07219", HTML: "#e34c26",
  "C++": "#f34b7d", Ruby: "#bd3434", Shell: "#658526",
};

function count(value: number | null): string {
  return value === null ? "未提供" : new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function time(value: string): string {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date(value));
}

async function readJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    const body: unknown = await response.json();
    throw new Error(typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
      ? body.error : `请求失败（HTTP ${response.status}）`);
  }
  return response.json();
}

function ProjectCard({ item }: { item: Repository }) {
  const [owner, name] = item.name.split("/");
  return (
    <article className="project-card">
      <div className="card-heading">
        <div className="owner-avatar" aria-hidden="true">{owner.slice(0, 2).toUpperCase()}</div>
        <div className="repo-name">
          <span className="repo-owner">{owner} /</span>
          <h2><a href={item.url} target="_blank" rel="noreferrer">{name}<ArrowUpRight size={16} /></a></h2>
        </div>
        <span className={`rank ${item.rank <= 3 ? "rank-top" : ""}`} aria-label={`原榜单第 ${item.rank} 名`}>#{String(item.rank).padStart(2, "0")}</span>
      </div>
      <div className="project-copy">
        {item.summary ? <p>{item.summary}</p> :
          <p className="pending-summary"><Globe2 size={16} />中文简介待生成；可展开查看原始资料。</p>}
      </div>
      <div className="card-tags">
        {item.summaryLimited && <span className="limited-tag">资料有限</span>}
        <span className="summary-label">{item.summaryKind === "editorial" ? "人工整理 · 演示" :
          item.summaryKind === "original" ? "项目中文原文" :
            item.summary ? `AI 整理 · ${item.summarySource === "readme" ? "含 README 资料" : "项目简介"}` : "原文预览"}</span>
      </div>
      <details className="original-description">
        <summary>资料来源<ChevronDown size={13} /></summary>
        <p>{item.description || "仓库未填写原始简介。"}</p>
        {item.summarySource === "readme" && <p>补充资料：<a href={`${item.url}#readme`} target="_blank" rel="noreferrer">公开 README<ArrowUpRight size={12} /></a></p>}
        {item.summaryLimited && <p>现有公开资料不足以完整说明用途，建议阅读原文后判断。</p>}
      </details>
      <div className="card-footer">
        <span className="language"><i style={{ background: languageColors[item.language ?? ""] ?? "#737d70" }} />{item.language ?? "未标注"}</span>
        <span title="总 Star"><Star size={14} />{count(item.stars)}</span>
        <span className="forks" title="总 Fork"><GitFork size={14} />{count(item.forks)}</span>
        <span className="growth" title="GitHub daily 统计窗口内新增 Star，并非北京时间自然日">{item.addedStars === null ? "新增未提供" : `+${item.addedStars.toLocaleString()} ★`}</span>
      </div>
    </article>
  );
}

export default function App() {
  const [view, setView] = useState(() => readView(window.location.search));
  const [dates, setDates] = useState<string[]>([]);
  const [data, setData] = useState<TrendingResponse | null>(null);
  const [query, setQuery] = useState("");
  const [language, setLanguage] = useState("all");
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [shareMessage, setShareMessage] = useState("");

  useEffect(() => {
    const onPopState = () => { setView(readView(window.location.search)); setQuery(""); setLanguage("all"); };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setDates([]);
    setShareMessage("");
    setError(view.error);
    if (view.error) { setLoading(false); return () => controller.abort(); }
    setLoading(true);
    const params = new URLSearchParams({ mode: view.mode });
    if (view.date) params.set("date", view.date);
    Promise.all([
      readJson<TrendingResponse>(`/api/trending?${params}`, controller.signal),
      readJson<{ dates: string[] }>(`/api/dates?mode=${view.mode}`, controller.signal),
    ]).then(([result, available]) => { setData(result); setDates(available.dates); })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        console.error("trending_request_failed", failure);
        setError(failure instanceof Error ? failure.message : "榜单加载失败，请重试");
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [view, refresh]);

  const items = data?.snapshot.items ?? [];
  const languages = useMemo(() => [...new Set(items.flatMap((item) => item.language ? [item.language] : []))].sort(), [items]);
  const filtered = useMemo(() => filterRepositories(items, query, language), [items, query, language]);
  const snapshot = data?.snapshot;
  const sample = view.mode === "demo";
  const status = data ? readingStatus(data.snapshot, Boolean(view.date), data.update) : null;
  const historical = Boolean(view.date && data && view.date < data.update.date);
  const stale = snapshot && !sample && !historical && isStale(snapshot.sourceUpdatedAt);
  const fixedPath = snapshot ? snapshotPath(snapshot.date, view.mode) : null;
  const notificationText = data ? {
    accepted: "微信早报：平台已受理（不代表已读）", pending: "微信早报：等待发送",
    disabled: "微信推送未启用", sending: "微信早报发送中", failed: "微信发送失败，等待处理", unknown: "微信发送结果待核对",
  }[data.update.notification] : "";

  function chooseDate(date: string) {
    const params = new URLSearchParams();
    if (sample) params.set("mode", "demo");
    if (date) params.set("date", date);
    window.history.pushState(null, "", params.size ? `/?${params}` : "/");
    setView(readView(window.location.search));
    setQuery(""); setLanguage("all");
  }

  async function copyLink() {
    if (!fixedPath) return;
    try {
      await navigator.clipboard.writeText(new URL(fixedPath, SITE_URL).href);
      setShareMessage("已复制本期固定链接");
    } catch (failure) {
      console.error("copy_link_failed", failure);
      setShareMessage("复制失败，请长按“本期固定链接”复制");
    }
  }

  return (
    <>
      <header className="site-header"><div className="header-inner">
        <a className="brand" href="/" aria-label="开源早报首页"><span className="brand-icon"><Terminal size={22} /></span><span><strong>开源早报<span className="brand-dot">.</span></strong><small>GITHUB TRENDING · 中文版</small></span></a>
        <nav aria-label="主导航"><a href="/">今日榜单</a><a href="#about-data">关于数据</a></nav>
        <a className="github-link" href="https://github.com/Wang9977/github-trending" target="_blank" rel="noreferrer"><GitBranch size={16} /><span>GitHub</span></a>
      </div></header>
      <main className="page-shell" id="discover">
        <section className="edition-heading">
          <div><p className="eyebrow">{sample ? "独立演示 · 非真实排名" : "每天 3 分钟，发现值得了解的开源项目"}</p><h1>{snapshot?.date ?? (view.date || "今日")} <span>{sample ? "演示榜单" : "开源早报"}</span></h1></div>
          <div className="edition-actions">
            {fixedPath && <><a href={fixedPath} className="fixed-link">本期固定链接<ArrowUpRight size={13} /></a><button type="button" className="icon-button" aria-label="复制本期链接" onClick={copyLink}><Copy size={16} /></button></>}
          </div>
        </section>
        {shareMessage && <p className="share-result" role="status">{shareMessage}</p>}
        <div className={`edition-status ${status?.warning ? "warning" : ""}`} role="status">
          {status?.warning ? <AlertCircle size={15} /> : <span className="status-dot" />}
          <strong>{loading ? "正在读取榜单" : status?.label ?? "榜单暂不可用"}</strong>
          <span>{snapshot ? `${items.length} 个项目 · 保留原榜顺序` : "每日 08:45 准备 · 09:00 微信早报"}</span>
        </div>
        {status?.warning && <p className="state-explanation">{status.message}</p>}
        {stale && <p className="inline-warning"><AlertCircle size={14} />源数据已超过 12 小时，请留意榜单日期和来源时间。</p>}
        <div className="toolbar">
          <div className="search-field"><Search size={17} /><input type="search" aria-label="搜索项目" placeholder="搜索项目、用途或中文简介" value={query} onChange={(event) => setQuery(event.target.value)} />{query && <button type="button" aria-label="清空搜索" onClick={() => setQuery("")}><X size={14} /></button>}</div>
          <div className="select-field"><select aria-label="当前榜单语言筛选" value={language} onChange={(event) => setLanguage(event.target.value)}><option value="all">全部语言</option>{languages.map((entry) => <option key={entry}>{entry}</option>)}</select><ChevronDown size={13} /></div>
          <div className="select-field date-select"><CalendarDays size={14} /><select aria-label="选择快照日期" value={view.date} onChange={(event) => chooseDate(event.target.value)}><option value="">{sample ? "最新演示" : "最新榜单"}</option>{view.date && !dates.includes(view.date) && <option value={view.date}>{view.date}</option>}{dates.map((entry) => <option key={entry} value={entry}>{entry}</option>)}</select><ChevronDown size={13} /></div>
          <button type="button" className="icon-button refresh-button" aria-label="重新加载榜单" disabled={loading} onClick={() => setRefresh((value) => value + 1)}><RefreshCw size={16} className={loading ? "spinning" : ""} /></button>
        </div>
        <div className="list-meta"><span>{query || language !== "all" ? `找到 ${filtered.length} 个项目` : "完整榜单 · 非本站推荐排名"}</span><span>GitHub daily</span></div>
        {language !== "all" && <p className="filter-note">仅筛选当前全语言榜单，不代表 {language} 专属榜单。</p>}
        {loading ? <div className="projects-grid" aria-busy="true" aria-label="正在加载榜单">{Array.from({ length: 4 }, (_, index) => <div className="skeleton-card" key={index}><div /><div /><div /></div>)}</div> :
          error ? <div className="empty-state" role="alert"><AlertCircle size={28} /><h2>暂时没能取得榜单</h2><p>{error}</p><p>不会自动用其他日期或演示数据替代。</p><a className="primary-button" href="/">返回今日榜单</a>{!view.error && <button type="button" onClick={() => setRefresh((value) => value + 1)}>重新尝试</button>}</div> :
            filtered.length ? <div className="projects-grid">{filtered.map((item) => <ProjectCard key={item.name} item={item} />)}</div> :
              <div className="empty-state"><Search size={28} /><h2>没有匹配的项目</h2><p>试试其他关键词或语言。</p><button type="button" className="primary-button" onClick={() => { setQuery(""); setLanguage("all"); }}>清除筛选</button></div>}
        {!loading && !error && <p className="list-end">已展示 {filtered.length} 个项目。把时间留给真正感兴趣的那一个。</p>}
        {snapshot && <details className="source-details"><summary>本期数据与更新说明<ChevronDown size={14} /></summary><div>
          <p>{status?.message}</p>
          <p>源数据：{time(snapshot.sourceUpdatedAt)} · 本站读取：{snapshot.fetchedAt ? time(snapshot.fetchedAt) : "演示无采集"} · 中文发布：{snapshot.publishedAt ? time(snapshot.publishedAt) : "尚未发布"}（北京时间）</p>
          {!sample && <p>{historical ? "你正在阅读历史快照，以下通知状态为今日运行情况。" : ""}{notificationText}</p>}
          <p>这里是每日快照，不是实时榜单。部分简介由模型依据公开资料整理，请结合来源判断。</p>
        </div></details>}
        <section className="about-panel" id="about-data"><Terminal size={22} /><div><h2>开源无国界，发现无门槛。</h2><p>08:45 准备中文榜单，09:00 触发微信早报。上游数据与消息投递可能延迟；失败时保留已有榜单，不伪造今日内容。</p><div className="about-links"><a href={SOURCE_PAGE} target="_blank" rel="noreferrer">数据来源<ArrowUpRight size={12} /></a><a href="https://github.com/trending?since=daily" target="_blank" rel="noreferrer">GitHub 原榜<ArrowUpRight size={12} /></a></div></div></section>
        <p className="schedule-note"><Clock3 size={14} />下次计划推送：{time(nextUpdate())} 北京时间；触发不等于手机已送达。</p>
      </main>
      <footer className="site-footer"><span>开源早报 · 为好奇心而构建</span><a href={sample ? "/" : "/?mode=demo"}>{sample ? "返回真实榜单" : "查看独立演示"}</a><a href="https://github.com/Wang9977/github-trending" target="_blank" rel="noreferrer">开源代码<GitBranch size={13} /></a></footer>
    </>
  );
}
