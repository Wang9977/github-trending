import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown, ArrowRight, ArrowUpRight, AlertCircle, CalendarDays, Check,
  ChevronDown, Clock3, GitBranch, GitFork, Globe2, Radio, RefreshCw, Search,
  ShieldCheck, SlidersHorizontal, Sparkles, Star, Sun, Terminal, X,
} from "lucide-react";
import { SOURCE_PAGE, filterRepositories, isStale, nextUpdate } from "../shared/data";
import type { Mode, Repository, TrendingResponse } from "../shared/types";

const languageColors: Record<string, string> = {
  TypeScript: "#3178c6", JavaScript: "#dfbb24", Python: "#3572a5",
  Rust: "#c56d45", Go: "#00a4bc", Java: "#b07219", HTML: "#e34c26",
  "C++": "#f34b7d", Ruby: "#bd3434", Shell: "#80a044",
};

function count(value: number | null): string {
  if (value === null) return "未提供";
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value);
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
    const message = typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
      ? body.error : `请求失败（HTTP ${response.status}）`;
    throw new Error(message);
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
          <span className="repo-owner">{owner} <span>/</span></span>
          <h3><a href={item.url} target="_blank" rel="noreferrer">{name}<ArrowUpRight size={16} /></a></h3>
        </div>
        <span className={`rank ${item.rank <= 3 ? "rank-top" : ""}`} aria-label={`原榜单第 ${item.rank} 名`}>
          <span>#</span>{String(item.rank).padStart(2, "0")}
        </span>
      </div>
      <div className="project-copy">
        {item.summary
          ? <p>{item.summary}</p>
          : <div className="pending-summary"><Globe2 size={17} /><div><strong>中文简介待生成</strong><p>当前为免费数据源原文预览，尚未发布中文快照。</p></div></div>}
      </div>
      <div className="card-tags">
        <span className="category-tag">{item.category ?? (item.summary ? "开源项目" : "原文预览")}</span>
        <span className="summary-label">
          {item.summaryKind === "editorial" ? "人工整理 · 演示" :
            item.summaryKind === "generated" ? (item.summarySource === "readme" ? "AI 中文简介 · README" : "AI 中文简介") :
            item.summaryKind === "original" ? "原生中文简介" : "未生成摘要"}
        </span>
      </div>
      <details className="original-description">
        <summary>{item.summarySource === "readme" ? "查看 README 来源" : "查看原始简介"}<ChevronDown size={13} /></summary>
        <p>{item.description || "数据源未提供原始简介。"}</p>
        {item.summarySource === "readme" && <p>中文简介依据<a href={`${item.url}#readme`} target="_blank" rel="noreferrer">项目公开 README</a>整理。</p>}
      </details>
      <div className="card-footer">
        <span className="language"><i style={{ background: languageColors[item.language ?? ""] ?? "#929b93" }} />{item.language ?? "未标注"}</span>
        <span className="repo-stat" title={item.stars?.toLocaleString() ?? "未提供"}><Star size={14} />{count(item.stars)}</span>
        <span className="repo-stat forks" title={item.forks?.toLocaleString() ?? "未提供"}><GitFork size={14} />{count(item.forks)}</span>
        <span className="growth" title="GitHub daily 统计窗口内新增 Star，并非北京时间自然日">
          <Sparkles size={13} />{item.addedStars === null ? "未提供" : `+${item.addedStars.toLocaleString()}`}
        </span>
      </div>
    </article>
  );
}

export default function App() {
  const [mode, setMode] = useState<Mode>("live");
  const [date, setDate] = useState("");
  const [dates, setDates] = useState<string[]>([]);
  const [data, setData] = useState<TrendingResponse | null>(null);
  const [query, setQuery] = useState("");
  const [language, setLanguage] = useState("all");
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setData(null);
    const params = new URLSearchParams({ mode });
    if (date) params.set("date", date);
    Promise.all([
      readJson<TrendingResponse>(`/api/trending?${params}`, controller.signal),
      readJson<{ dates: string[] }>(`/api/dates?mode=${mode}`, controller.signal),
    ]).then(([result, available]) => {
      setData(result);
      setDates(available.dates);
    }).catch((failure: unknown) => {
      if (controller.signal.aborted) return;
      console.error("trending_request_failed", failure);
      setError(failure instanceof Error ? failure.message : "榜单加载失败，请重试");
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [mode, date, refresh]);

  const items = data?.snapshot.items ?? [];
  const languages = useMemo(() =>
    [...new Set(items.flatMap((item) => item.language ? [item.language] : []))].sort(), [items]);
  const filtered = useMemo(() => filterRepositories(items, query, language), [items, query, language]);
  const additions = items.reduce((total, item) => total + (item.addedStars ?? 0), 0);
  const missingAdditions = items.some((item) => item.addedStars === null);
  const snapshot = data?.snapshot;
  const sample = mode === "demo";
  const stale = snapshot && !sample && isStale(snapshot.sourceUpdatedAt);
  const calendarDate = snapshot ? new Date(`${snapshot.date}T12:00:00+08:00`) : new Date();
  const displayDate = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", month: "long", day: "numeric", weekday: "long",
  }).format(calendarDate);

  function changeMode(next: Mode) {
    setMode(next);
    setDate("");
    setDates([]);
    setQuery("");
    setLanguage("all");
  }

  return (
    <>
      <header className="site-header">
        <div className="header-inner">
          <a className="brand" href="/" aria-label="开源早报首页">
            <span className="brand-icon"><Terminal size={24} strokeWidth={2.2} /></span>
            <span><strong>开源早报<span className="brand-dot">.</span></strong><small>GITHUB TRENDING · 中文版</small></span>
          </a>
          <nav aria-label="主导航"><a className="nav-active" href="#discover">发现项目</a><a href="#about-data">关于数据<ArrowUpRight size={12} /></a></nav>
          <a className="github-link" href="https://github.com/Wang9977/github-trending" target="_blank" rel="noreferrer"><GitBranch size={17} /><span>GitHub</span><ArrowUpRight size={13} /></a>
        </div>
      </header>

      <main className="page-shell">
        <section className="hero">
          <div className="hero-copy">
            <div className="eyebrow"><span className="status-dot" />GOOD MORNING, DEVELOPERS</div>
            <h1>好项目，不该<br />被语言<span className="hero-emphasis">藏起来<svg viewBox="0 0 220 12" aria-hidden="true"><path d="M3 8C53 1 152 1 216 6" /></svg></span>。</h1>
            <p className="hero-description">每天一份开源灵感，用中文读懂 GitHub 热门项目。<br className="desktop-break" />少一点信息噪音，多一点发现的乐趣。</p>
            <a className="hero-cta" href="#discover">探索今日项目<ArrowDown size={15} /></a>
            <div className="hero-footnote"><Check size={13} />保留原始排名<span>·</span><Check size={13} />中文项目简介<span>·</span><Check size={13} />开放数据来源</div>
          </div>
          <aside className="daily-card" aria-label="更新计划">
            <div className="daily-card-top"><span><span className="tiny-square" /> THE DAILY OPEN SOURCE</span><Sun size={25} strokeWidth={1.5} /></div>
            <div className="daily-date">{displayDate}{sample && <span>示例日期</span>}</div>
            <p className="daily-title">你的下一份灵感，<br />从这里开始。</p>
            <div className="daily-time"><strong>09<span>:</span>00</strong><span>BEIJING<br />TIME / UTC+8</span></div>
            <div className="daily-card-bottom"><Clock3 size={14} /><span>每日更新计划</span><span className="plan-tag">部署后生效</span></div>
            <span className="daily-decoration" aria-hidden="true">↗</span>
          </aside>
        </section>

        <section className="stats-strip" aria-label={sample ? "演示数据统计" : "当前榜单统计"}>
          <div><span className="stat-icon"><GitBranch size={19} /></span><span><strong>{!data ? "—" : items.length}<small>个</small></strong><p>榜单开源项目</p></span></div>
          <div><span className="stat-icon"><Globe2 size={19} /></span><span><strong>{!data ? "—" : languages.length}<small>种</small></strong><p>覆盖编程语言</p></span></div>
          <div><span className="stat-icon"><Star size={19} /></span><span><strong>{!data ? "—" : count(additions)}<small>stars</small></strong><p>榜单本期新增{missingAdditions ? "（部分缺失）" : ""}</p></span></div>
          <div className="stats-note"><span className="status-dot" /><span>{sample ? "演示模式 · 所有数值均为示例" : snapshot?.status === "published" ? "中文快照已发布" : "第三方数据 · 未发布预览"}<small>{sample ? "切换实时预览，连接真实榜单" : "数据时间与网站读取时间分别标注"}</small></span></div>
        </section>

        <section className="discover-section" id="discover">
          <div className="section-heading">
            <div><div className="section-eyebrow">YOUR DAILY DISCOVERY</div><h2>开源风向标<span className="count-badge">{items.length}</span></h2><p>那些正在被开发者关注的好项目。</p></div>
            <div className="mode-switch" aria-label="数据模式">
              <button type="button" className={sample ? "selected" : ""} aria-pressed={sample} onClick={() => changeMode("demo")}><Sparkles size={14} />演示快照</button>
              <button type="button" className={!sample ? "selected" : ""} aria-pressed={!sample} onClick={() => changeMode("live")}><Radio size={14} />实时预览</button>
            </div>
          </div>

          <div className={`data-notice ${stale || data?.lastRun?.status === "failed" ? "notice-warning" : ""}`}>
            {sample ? <ShieldCheck size={17} /> : <Globe2 size={17} />}
            <p>{sample
              ? <><strong>这是一份演示快照。</strong>项目、排名及统计均为展示示例，并非当日真实榜单；中文简介为人工整理。</>
              : snapshot?.status === "published"
                ? <><strong>已发布中文快照。</strong>源数据：{time(snapshot.sourceUpdatedAt)}，发布：{snapshot.publishedAt ? time(snapshot.publishedAt) : "未提供"}（北京时间）。</>
                : <><strong>免费数据源实时预览。</strong>保留上游顺序；缺少中文简介的项目不会冒充已发布中文榜单。</>}
            </p>
            <a href={sample ? "#about-data" : SOURCE_PAGE} target={sample ? undefined : "_blank"} rel="noreferrer">了解来源<ArrowUpRight size={12} /></a>
          </div>
          {stale && <div className="inline-warning"><AlertCircle size={16} />源数据已超过 12 小时，请注意其时效性。</div>}
          {data?.lastRun?.status === "failed" && <div className="inline-warning"><AlertCircle size={16} />最近同步失败：{data.lastRun.error}。继续保留上一份成功快照。</div>}
          {!sample && snapshot?.status === "preview" && <div className="preview-help">{data?.summaryConfigured ? "模型已配置。通过受保护的同步入口生成中文简介并发布完整快照。" : "尚未配置中文模型。预览不调用付费模型；配置服务端模型后，可生成并保存完整中文快照。"}</div>}

          <div className="toolbar">
            <div className="search-field"><Search size={17} /><input type="search" aria-label="搜索项目" placeholder="搜索项目、关键词或中文简介..." value={query} onChange={(event) => setQuery(event.target.value)} />{query && <button type="button" aria-label="清空搜索" onClick={() => setQuery("")}><X size={14} /></button>}<span className="search-hint">搜索</span></div>
            <div className="select-field language-select"><SlidersHorizontal size={15} /><select aria-label="当前榜单语言筛选" value={language} onChange={(event) => setLanguage(event.target.value)}><option value="all">全部语言</option>{languages.map((entry) => <option key={entry}>{entry}</option>)}</select><ChevronDown size={13} /></div>
            <div className="select-field date-select"><CalendarDays size={15} /><select aria-label="选择快照日期" value={date} onChange={(event) => setDate(event.target.value)}><option value="">{sample ? "最新演示快照" : "最新可用榜单"}</option>{dates.map((entry) => <option key={entry} value={entry}>{entry}{sample ? " · 示例" : ""}</option>)}</select><ChevronDown size={13} /></div>
            <button type="button" className="refresh-button" aria-label="重新加载榜单" title="重新读取榜单，不触发模型生成" disabled={loading} onClick={() => setRefresh((value) => value + 1)}><RefreshCw size={17} className={loading ? "spinning" : ""} /></button>
          </div>
          <div className="list-meta"><span><span className="list-indicator" />{query || language !== "all" ? `筛选到 ${filtered.length} 个项目` : "今日榜 · 全语言"}<span className="meta-divider">/</span>按上游顺序排列</span><span>{sample ? "示例统计，非实时数据" : snapshot ? `源数据 ${time(snapshot.sourceUpdatedAt)} · 北京时间` : "连接数据源中"}</span></div>
          {language !== "all" && <p className="filter-note">仅筛选当前全语言榜单，不代表 GitHub 的 {language} 专属 Trending 榜单。</p>}

          {loading ? <div className="projects-grid" aria-busy="true" aria-label="正在加载榜单">{Array.from({ length: 6 }, (_, index) => <div className="skeleton-card" key={index}><div /><div /><div /><div /></div>)}</div>
            : error ? <div className="empty-state" role="alert"><AlertCircle size={32} /><h3>暂时没能取得榜单</h3><p>{error}</p><p>不会自动用演示数据替代真实数据。</p><button className="primary-button" type="button" onClick={() => setRefresh((value) => value + 1)}>重新尝试<RefreshCw size={14} /></button></div>
              : filtered.length ? <div className="projects-grid">{filtered.map((item) => <ProjectCard key={item.name} item={item} />)}</div>
                : <div className="empty-state"><Search size={32} /><h3>还没有匹配的项目</h3><p>试试其他关键词，或看看全部语言的项目。</p><button type="button" className="primary-button" onClick={() => { setQuery(""); setLanguage("all"); }}>清除筛选<ArrowRight size={14} /></button></div>}

          {!loading && !error && <div className="list-end"><span /><span>已看完{query || language !== "all" ? "筛选后的" : "这份榜单的"} {filtered.length} 个项目，明天再来发现新灵感<Sparkles size={13} /></span><span /></div>}
        </section>

        <section className="about-panel" id="about-data">
          <div className="about-icon"><Terminal size={23} /></div>
          <div><h2>开源无国界，发现无门槛。</h2><p>我们不制造排名，只让好项目更容易被理解。真实数据来自社区维护的 GitHub Trending 快照，原始项目版权归各作者所有。</p><div className="about-links"><a href={SOURCE_PAGE} target="_blank" rel="noreferrer">数据源项目<ArrowUpRight size={12} /></a><a href="https://github.com/trending?since=daily" target="_blank" rel="noreferrer">GitHub 原榜单<ArrowUpRight size={12} /></a></div></div>
          <div className="schedule-note"><Clock3 size={16} /><strong>下次计划触发</strong><span>{time(nextUpdate())} 北京时间</span><small>仅部署并配置后生效，上游更新可能延迟</small></div>
        </section>
      </main>
      <footer className="site-footer"><span>开源早报<span className="brand-dot">.</span><small>为好奇心而构建</small></span><span>Built for the open-source community <span className="footer-spark">✳</span></span><a href="https://github.com/Wang9977/github-trending" target="_blank" rel="noreferrer">开源代码<GitBranch size={14} /></a></footer>
    </>
  );
}
