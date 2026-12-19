import { useEffect, useMemo, useState } from "react";
import type { ChangeEvent } from "react";
import {
  ArrowUpRight, AlertCircle, CalendarDays, ChevronDown, Clock3, Copy,
  Bookmark, Download, GitBranch, GitFork, Globe2, RefreshCw, Search, Star, Terminal, X,
} from "lucide-react";
import { SITE_URL, SOURCE_PAGE, filterRepositories, isStale, nextUpdate, snapshotPath } from "../shared/data";
import { readView, readingStatus } from "../shared/view";
import { TOPICS, discoveryLabel, selectHighlights, topicsFor } from "../shared/discovery";
import type { TopicId } from "../shared/discovery";
import { MAX_LIBRARY_BYTES, mergeLibrary, parseLibrary } from "../shared/library";
import type { FeedbackKind } from "../shared/library";
import { useLibrary } from "./useLibrary";
import BriefingPage from "./BriefingPage";
import type { Repository, TrendingResponse, WeeklyResponse } from "../shared/types";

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

function ProjectCard({ item, saved, feedback, onSave, onFeedback, context }: {
  item: Repository; saved: boolean; feedback?: FeedbackKind; onSave: () => void;
  onFeedback: (kind: FeedbackKind | "") => void; context?: string;
}) {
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
        {discoveryLabel(item) && <span className="discovery-tag">{discoveryLabel(item)}</span>}
        {topicsFor(item).map((id) => <span className="topic-tag" key={id}>{TOPICS.find((topic) => topic.id === id)?.label}</span>)}
        {item.summaryLimited && <span className="limited-tag">资料有限</span>}
        <span className="summary-label">{item.summaryKind === "editorial" ? "人工整理 · 演示" :
          item.summaryKind === "original" ? "项目中文原文" :
            item.summary ? `AI 整理 · ${item.summarySource === "readme" ? "含 README 资料" : "项目简介"}` : "原文预览"}</span>
      </div>
      {context && <p className="project-context">{context}</p>}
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
      <div className="reader-actions">
        <button type="button" className={saved ? "saved" : ""} aria-label={`${saved ? "取消收藏" : "稍后看"} ${item.name}`} aria-pressed={saved} onClick={onSave}><Bookmark size={14} fill={saved ? "currentColor" : "none"} />{saved ? "已收藏" : "稍后看"}</button>
        <select aria-label={`本机反馈 ${item.name}`} value={feedback ?? ""} onChange={(event) => onFeedback(event.target.value as FeedbackKind | "")}>
          <option value="">反馈（仅本机）</option><option value="useful">有用</option><option value="not-interested">不感兴趣</option><option value="incorrect">简介有误</option>
        </select>
      </div>
      {feedback === "incorrect" && <a className="report-link" href={`https://github.com/Wang9977/github-trending/issues/new?${new URLSearchParams({ title: `简介问题：${item.name}`, body: `项目：${item.url}\n\n当前简介：${item.summary ?? "未生成"}\n\n具体问题及依据：\n` })}`} target="_blank" rel="noreferrer">向维护者反馈（需自行提交）<ArrowUpRight size={12} /></a>}
    </article>
  );
}

export default function App() {
  const [view, setView] = useState(() => readView(window.location.search));
  const isArchive = view.tab === "sent";
  const [dates, setDates] = useState<string[]>([]);
  const [data, setData] = useState<TrendingResponse | null>(null);
  const [query, setQuery] = useState("");
  const [language, setLanguage] = useState("all");
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [shareMessage, setShareMessage] = useState("");
  const [topic, setTopic] = useState("all");
  const [weekly, setWeekly] = useState<WeeklyResponse | null>(null);
  const [weeklyError, setWeeklyError] = useState<string | null>(null);
  const [weeklyLoading, setWeeklyLoading] = useState(false);
  const { library, error: storageError, save: saveLibrary } = useLibrary();

  useEffect(() => {
    const onPopState = () => { setView(readView(window.location.search)); setQuery(""); setLanguage("all"); setTopic("all"); };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setDates([]);
    setShareMessage("");
    setError(view.error);
    if (view.error || isArchive) { setLoading(false); return () => controller.abort(); }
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
  }, [view.mode, view.date, view.error, isArchive, refresh]);

  useEffect(() => {
    if (view.tab !== "weekly" || view.error) return;
    const controller = new AbortController();
    setWeekly(null); setWeeklyError(null);
    if (view.mode === "demo") {
      setWeeklyError("演示模式不提供真实周报，请返回真实榜单。");
      setWeeklyLoading(false);
      return () => controller.abort();
    }
    setWeeklyLoading(true);
    readJson<WeeklyResponse>(`/api/weekly${view.date ? `?date=${view.date}` : ""}`, controller.signal)
      .then(setWeekly).catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        console.error("weekly_request_failed", failure);
        setWeeklyError(failure instanceof Error ? failure.message : "周报读取失败");
      }).finally(() => { if (!controller.signal.aborted) setWeeklyLoading(false); });
    return () => controller.abort();
  }, [view.tab, view.mode, view.date, view.error, refresh]);

  const items = data?.snapshot.items ?? [];
  const selectedTab = view.tab;
  const tabItems = selectedTab === "saved" ? library.saved.map((entry) => entry.project) :
    selectedTab === "weekly" ? weekly?.items.map((entry) => entry.project) ?? [] : items;
  const languages = useMemo(() => [...new Set(tabItems.flatMap((item) => item.language ? [item.language] : []))].sort(), [tabItems]);
  const visible = filterRepositories(tabItems, query, language).filter((item) =>
    (topic === "all" || topicsFor(item).includes(topic as TopicId)) &&
    (selectedTab !== "highlights" || library.feedback[item.name.toLowerCase()] !== "not-interested" &&
      (!library.interests.length || topicsFor(item).some((id) => library.interests.includes(id)))));
  const filtered = selectedTab === "highlights" ? selectHighlights(visible) : visible;
  const snapshot = data?.snapshot;
  const sample = view.mode === "demo";
  const status = data ? readingStatus(data.snapshot, Boolean(view.date), data.update) : null;
  const historical = Boolean(view.date && data && view.date < data.update.date);
  const stale = snapshot && !sample && !historical && isStale(snapshot.sourceUpdatedAt);
  const fixedPath = selectedTab === "saved" ? null : selectedTab === "weekly" && weekly
    ? snapshotPath(weekly.to, "live", "weekly") : snapshot ? snapshotPath(snapshot.date, view.mode, selectedTab === "all" ? "all" : undefined) : null;
  const activeLoading = selectedTab === "saved" ? false : selectedTab === "weekly" ? weeklyLoading : loading;
  const activeError = view.error || (selectedTab === "saved" ? null : selectedTab === "weekly" ? weeklyError : error);
  const notificationText = data ? {
    accepted: "微信早报：平台已受理（不代表已读）", pending: "微信早报：等待发送",
    disabled: "微信推送未启用", sending: "微信早报发送中", failed: "微信发送失败，等待处理", unknown: "微信发送结果待核对",
  }[data.update.notification] : "";

  function navigate(date: string, tab = view.tab) {
    const params = new URLSearchParams();
    if (sample) params.set("mode", "demo");
    if (date) params.set("date", date);
    if (tab !== "highlights") params.set("tab", tab);
    window.history.pushState(null, "", params.size ? `/?${params}` : "/");
    setView(readView(window.location.search));
    setQuery(""); setLanguage("all"); setTopic("all");
  }

  function toggleSaved(item: Repository, editionDate: string) {
    const key = item.name.toLowerCase();
    const exists = library.saved.some((entry) => entry.project.name.toLowerCase() === key);
    const saved = exists ? library.saved.filter((entry) => entry.project.name.toLowerCase() !== key) :
      [{ project: item, date: editionDate, savedAt: new Date().toISOString() }, ...library.saved];
    if (saveLibrary({ ...library, saved })) setShareMessage(exists ? "已从本机收藏移除" : "已保存到本机，换设备请导出备份");
  }

  function setFeedback(item: Repository, kind: FeedbackKind | "") {
    const feedback = { ...library.feedback };
    if (kind) feedback[item.name.toLowerCase()] = kind;
    else delete feedback[item.name.toLowerCase()];
    if (saveLibrary({ ...library, feedback })) setShareMessage("反馈已保存到本机；不感兴趣仅影响本站精选，不改动原榜。");
  }

  function setInterest(id: TopicId, checked: boolean) {
    saveLibrary({ ...library, interests: checked ? [...library.interests, id] : library.interests.filter((entry) => entry !== id) });
  }

  function exportLibrary() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(library, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url; link.download = "opensource-reader-backup.json"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setShareMessage("备份已导出；请保管好文件，它包含你的收藏与偏好，不含服务端密钥。");
  }

  async function importLibrary(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      if (file.size > MAX_LIBRARY_BYTES) throw new Error("备份文件不能超过 1 MB");
      const merged = mergeLibrary(library, parseLibrary(await file.text()));
      if (saveLibrary(merged, true)) setShareMessage("已合并导入收藏、兴趣和本机反馈；没有上传到服务器。");
    } catch (failure) {
      console.error("reader_import_failed", failure);
      setShareMessage(failure instanceof Error ? `导入失败：${failure.message}` : "导入失败，原有数据保持不变。");
    }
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

  if (selectedTab === "sent" && !view.error) return <BriefingPage date={view.date} demo={sample} />;

  return (
    <>
      <header className="site-header"><div className="header-inner">
        <a className="brand" href="/" aria-label="开源早报首页"><span className="brand-icon"><Terminal size={22} /></span><span><strong>开源早报<span className="brand-dot">.</span></strong><small>GITHUB TRENDING · 中文版</small></span></a>
        <nav aria-label="主导航"><a href="/">每日精选</a><a href="/?tab=weekly">近7日周报</a><a href="/?tab=sent">推送档案</a><a href="#subscriptions">兴趣与订阅</a></nav>
        <a className="github-link" href="https://github.com/Wang9977/github-trending" target="_blank" rel="noreferrer"><GitBranch size={16} /><span>GitHub</span></a>
      </div></header>
      <main className="page-shell" id="discover">
        <section className="edition-heading">
          <div><p className="eyebrow">{selectedTab === "saved" ? "仅保存在当前浏览器 · 可导出迁移" : sample ? "独立演示 · 非真实排名" : "每天 3 分钟，发现值得了解的开源项目"}</p><h1>{selectedTab === "saved" ? "我的收藏" : selectedTab === "weekly" ? "近7日" : snapshot?.date ?? (view.date || "今日")} <span>{selectedTab === "saved" ? "" : selectedTab === "weekly" ? "开源周报" : sample ? "演示榜单" : "开源早报"}</span></h1></div>
          <div className="edition-actions">
            {fixedPath && <><a href={fixedPath} className="fixed-link">本期固定链接<ArrowUpRight size={13} /></a><button type="button" className="icon-button" aria-label="复制本期链接" onClick={copyLink}><Copy size={16} /></button></>}
          </div>
        </section>
        {shareMessage && <p className="share-result" role="status">{shareMessage}</p>}
        {storageError && <p className="inline-warning" role="alert">{storageError}</p>}
        <div className={`edition-status ${status?.warning ? "warning" : ""}`} role="status">
          {status?.warning ? <AlertCircle size={15} /> : <span className="status-dot" />}
          <strong>{selectedTab === "saved" ? `${library.saved.length} 个本机收藏` : selectedTab === "weekly" ? "本站归档汇总" : loading ? "正在读取榜单" : status?.label ?? "榜单暂不可用"}</strong>
          <span>{selectedTab === "saved" ? "不依赖登录，不等于跨设备自动同步" : selectedTab === "weekly" ? weekly ? `${weekly.from} 至 ${weekly.to} · 已有 ${weekly.availableDays}/7 天数据` : "按出现天数汇总，不是 GitHub 周榜" : snapshot ? `${items.length} 个项目 · 原始排名保留` : "每日 08:45 准备 · 09:00 微信早报"}</span>
        </div>
        {status?.warning && selectedTab !== "saved" && selectedTab !== "weekly" && <p className="state-explanation">{status.message}</p>}
        {stale && selectedTab !== "saved" && selectedTab !== "weekly" && <p className="inline-warning"><AlertCircle size={14} />源数据已超过 12 小时，请留意榜单日期和来源时间。</p>}
        <div className="reading-tabs" role="tablist" aria-label="阅读方式">
          {([["highlights", view.date ? "本期精选" : "今日精选"], ["all", "完整原榜"], ["saved", `收藏 ${library.saved.length}`], ["weekly", "近7日周报"]] as const).map(([id, label]) =>
            <button type="button" role="tab" aria-selected={selectedTab === id} key={id} onClick={() => navigate(view.date, id)}>{label}</button>)}
        </div>
        <div className="toolbar">
          <div className="search-field"><Search size={17} /><input type="search" aria-label="搜索项目" placeholder="搜索项目、用途或中文简介" value={query} onChange={(event) => setQuery(event.target.value)} />{query && <button type="button" aria-label="清空搜索" onClick={() => setQuery("")}><X size={14} /></button>}</div>
          <div className="select-field"><select aria-label="当前榜单语言筛选" value={language} onChange={(event) => setLanguage(event.target.value)}><option value="all">全部语言</option>{languages.map((entry) => <option key={entry}>{entry}</option>)}</select><ChevronDown size={13} /></div>
          {selectedTab !== "saved" && <div className="select-field date-select"><CalendarDays size={14} /><select aria-label="选择快照日期" value={view.date} onChange={(event) => navigate(event.target.value)}><option value="">{sample ? "最新演示" : selectedTab === "weekly" ? "最近7日" : "最新榜单"}</option>{view.date && !dates.includes(view.date) && <option value={view.date}>{view.date}</option>}{dates.map((entry) => <option key={entry} value={entry}>{entry}</option>)}</select><ChevronDown size={13} /></div>}
          <button type="button" className="icon-button refresh-button" aria-label="重新加载榜单" disabled={loading} onClick={() => setRefresh((value) => value + 1)}><RefreshCw size={16} className={loading ? "spinning" : ""} /></button>
        </div>
        <div className="topic-filter"><label htmlFor="topic-filter">用途</label><select id="topic-filter" value={topic} onChange={(event) => setTopic(event.target.value)}><option value="all">全部用途</option>{TOPICS.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}</select><span>根据资料关键词归类，可能不完整</span></div>
        <div className="list-meta"><span>{selectedTab === "highlights" ? `本站精选 ${filtered.length} 项 · 非 GitHub 推荐排名` : selectedTab === "weekly" ? `本周汇总 ${filtered.length} 项 · 按出现天数排序` : `找到 ${filtered.length} 个项目 · ${selectedTab === "all" ? "保留原始顺序" : "本机保存顺序"}`}</span><span>{selectedTab === "highlights" && library.interests.length ? "已应用本机兴趣" : "原榜名次见卡片"}</span></div>
        {language !== "all" && <p className="filter-note">仅筛选当前全语言榜单，不代表 {language} 专属榜单。</p>}
        {activeLoading ? <div className="projects-grid" aria-busy="true" aria-label="正在加载榜单">{Array.from({ length: 4 }, (_, index) => <div className="skeleton-card" key={index}><div /><div /><div /></div>)}</div> :
          activeError ? <div className="empty-state" role="alert"><AlertCircle size={28} /><h2>暂时没能取得榜单</h2><p>{activeError}</p><p>不会自动用其他日期或演示数据替代。</p><a className="primary-button" href="/">返回今日榜单</a>{!view.error && <button type="button" onClick={() => setRefresh((value) => value + 1)}>重新尝试</button>}</div> :
            filtered.length ? <div className="projects-grid">{filtered.map((item) => {
              const saved = library.saved.find((entry) => entry.project.name.toLowerCase() === item.name.toLowerCase());
              const week = weekly?.items.find((entry) => entry.project.name.toLowerCase() === item.name.toLowerCase());
              const date = selectedTab === "saved" ? saved?.date ?? "" : selectedTab === "weekly" ? week?.lastDate ?? "" : snapshot?.date ?? "";
              return <ProjectCard key={item.name} item={item} saved={Boolean(saved)} feedback={library.feedback[item.name.toLowerCase()]}
                onSave={() => toggleSaved(item, date)} onFeedback={(kind) => setFeedback(item, kind)}
                context={selectedTab === "saved" ? `收藏自 ${date} 的快照；原榜名次不代表今日排名` : selectedTab === "weekly" ? `本周出现 ${week?.appearances} 天 · 最佳原榜 #${week?.bestRank} · 最近 ${date}` : undefined} />;
            })}</div> :
              <div className="empty-state"><Search size={28} /><h2>{selectedTab === "saved" ? "还没有匹配的收藏" : "没有匹配的项目"}</h2><p>{selectedTab === "saved" ? "在项目卡片点击“稍后看”，内容会保存在当前浏览器。" : "试试其他关键词、用途或语言；兴趣偏好可在下方调整。"}</p><button type="button" className="primary-button" onClick={() => { setQuery(""); setLanguage("all"); setTopic("all"); }}>清除筛选</button></div>}
        {!activeLoading && !activeError && <p className="list-end">已展示 {filtered.length} 个项目。用途标签基于文本规则，不代表质量背书。</p>}
        {snapshot && selectedTab !== "saved" && selectedTab !== "weekly" && <details className="source-details"><summary>本期数据与更新说明<ChevronDown size={14} /></summary><div>
          <p>{status?.message}</p>
          <p>源数据：{time(snapshot.sourceUpdatedAt)} · 本站读取：{snapshot.fetchedAt ? time(snapshot.fetchedAt) : "演示无采集"} · 中文发布：{snapshot.publishedAt ? time(snapshot.publishedAt) : "尚未发布"}（北京时间）</p>
          {!sample && <p>{historical ? "你正在阅读历史快照，以下通知状态为今日运行情况。" : ""}{notificationText}</p>}
          <p>这里是每日快照，不是实时榜单。部分简介由模型依据公开资料整理，请结合来源判断。</p>
        </div></details>}
        <section className="reader-settings" id="subscriptions"><h2>兴趣、订阅与本机数据</h2><p>兴趣只影响本站精选和你复制的 RSS 内容，不改变原榜，也不会改变现有微信接收人。反馈仅存在本机，不会自动发送给作者。</p>
          <div className="interest-options">{TOPICS.map((entry) => <label key={entry.id}><input type="checkbox" checked={library.interests.includes(entry.id)} onChange={(event) => setInterest(entry.id, event.target.checked)} />{entry.label}</label>)}</div>
          <div className="subscription-links"><a href={`/api/feed?period=daily${library.interests.length ? `&topics=${library.interests.join(",")}` : ""}`} target="_blank" rel="noreferrer">按兴趣订阅日更 RSS<ArrowUpRight size={13} /></a><a href={`/api/feed?period=weekly${library.interests.length ? `&topics=${library.interests.join(",")}` : ""}`} target="_blank" rel="noreferrer">按兴趣订阅周报 RSS<ArrowUpRight size={13} /></a></div>
          <p>将 RSS 链接复制到阅读器即可订阅。周报汇总最近 7 日本站已有数据，不是 GitHub 官方周榜；每自然周使用同一订阅条目，周内更新内容，不额外发送微信。</p>
          <div className="backup-actions"><button type="button" onClick={exportLibrary}><Download size={14} />导出收藏与偏好</button><label>导入合并备份<input type="file" accept=".json,application/json" aria-label="导入收藏备份" onChange={importLibrary} /></label></div>
          <p>换手机或浏览器：先导出 JSON，再在另一设备导入合并。无账号、不会自动云同步；清理浏览器数据可能丢失收藏。导入仅支持本站格式（最多 1 MB / 500 项）。</p>
        </section>
        <section className="about-panel" id="about-data"><Terminal size={22} /><div><h2>开源无国界，发现无门槛。</h2><p>08:45 准备中文榜单，09:00 触发微信早报。上游数据与消息投递可能延迟；失败时保留已有榜单，不伪造今日内容。</p><div className="about-links"><a href={SOURCE_PAGE} target="_blank" rel="noreferrer">数据来源<ArrowUpRight size={12} /></a><a href="https://github.com/trending?since=daily" target="_blank" rel="noreferrer">GitHub 原榜<ArrowUpRight size={12} /></a></div></div></section>
        <p className="schedule-note"><Clock3 size={14} />下次计划推送：{time(nextUpdate())} 北京时间；触发不等于手机已送达。</p>
      </main>
      <footer className="site-footer"><span>开源早报 · 为好奇心而构建</span><a href="/?tab=sent">实际推送档案</a><a href={sample ? "/" : "/?mode=demo"}>{sample ? "返回真实榜单" : "查看独立演示"}</a><a href="https://github.com/Wang9977/github-trending" target="_blank" rel="noreferrer">开源代码<GitBranch size={13} /></a></footer>
    </>
  );
}
