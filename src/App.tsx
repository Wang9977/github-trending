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
import LocaleSwitch from "./LocaleSwitch";
import { displayDescription, englishTopics, isLocale, LOCALE_KEY, translator } from "../shared/locale";
import type { Locale, Translate } from "../shared/locale";
import type { Repository, TrendingResponse, WeeklyResponse } from "../shared/types";

const languageColors: Record<string, string> = {
  TypeScript: "#3178c6", JavaScript: "#b79800", Python: "#3572a5",
  Rust: "#c56d45", Go: "#00859b", Java: "#b07219", HTML: "#e34c26",
  "C++": "#f34b7d", Ruby: "#bd3434", Shell: "#658526",
};

function count(value: number | null, t: Translate): string {
  return value === null ? t("未提供", "Not available") : new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function time(value: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, {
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

function ProjectCard({ item, saved, feedback, onSave, onFeedback, context, locale }: {
  item: Repository; saved: boolean; feedback?: FeedbackKind; onSave: () => void;
  onFeedback: (kind: FeedbackKind | "") => void; context?: string; locale: Locale;
}) {
  const [owner, name] = item.name.split("/");
  const t = translator(locale);
  const description = displayDescription(item, locale);
  const discovery = item.discovery;
  const badge = locale === "zh-CN" ? discoveryLabel(item) : discovery?.isNew
    ? `New in the last ${discovery.observedEditions} editions` : discovery && discovery.consecutiveDays > 1
      ? `Trending ${discovery.consecutiveDays >= 8 ? "at least " : ""}${discovery.consecutiveDays} days in a row` : null;
  return (
    <article className="project-card">
      <div className="card-heading">
        <div className="owner-avatar" aria-hidden="true">{owner.slice(0, 2).toUpperCase()}</div>
        <div className="repo-name">
          <span className="repo-owner">{owner} /</span>
          <h2><a href={item.url} target="_blank" rel="noreferrer">{name}<ArrowUpRight size={16} /></a></h2>
        </div>
        <span className={`rank ${item.rank <= 3 ? "rank-top" : ""}`} aria-label={t(`原榜单第 ${item.rank} 名`, `Original rank ${item.rank}`)}>#{String(item.rank).padStart(2, "0")}</span>
      </div>
      <div className="project-copy">
        {description.text ? <p lang={description.original ? undefined : "zh-CN"}>{description.text}</p> :
          <p className="pending-summary"><Globe2 size={16} />{t("中文简介待生成；可展开查看原始资料。", "No description is available here yet. See the project source.")}</p>}
      </div>
      <div className="card-tags">
        {badge && <span className="discovery-tag">{badge}</span>}
        {topicsFor(item).map((id) => <span className="topic-tag" key={id}>{locale === "en" ? englishTopics[id] : TOPICS.find((topic) => topic.id === id)?.label}</span>)}
        {item.summaryLimited && <span className="limited-tag">{t("资料有限", "Limited source material")}</span>}
        <span className="summary-label">{locale === "en" ? description.original ? "Original GitHub description" : item.summary ? "Chinese summary" : "Source preview" :
          item.summaryKind === "editorial" ? "人工整理 · 演示" : item.summaryKind === "original" ? "项目中文原文" :
            item.summary ? `AI 整理 · ${item.summarySource === "readme" ? "含 README 资料" : "项目简介"}` : "原文预览"}</span>
      </div>
      {context && <p className="project-context">{context}</p>}
      <details className="original-description">
        <summary>{t("资料来源", "Source material")}<ChevronDown size={13} /></summary>
        {!description.original && <p>{item.description || t("仓库未填写原始简介。", "No original repository description.")}</p>}
        {locale === "en" && description.original && item.summary && <p>Chinese summary: <span lang="zh-CN">{item.summary}</span></p>}
        <p>{t("补充资料：", "More information: ")}<a href={`${item.url}#readme`} target="_blank" rel="noreferrer">{t("公开 README", "Public README")}<ArrowUpRight size={12} /></a></p>
        {item.summaryLimited && <p>{t("现有公开资料不足以完整说明用途，建议阅读原文后判断。", "Public material is limited; check the original source for context.")}</p>}
      </details>
      <div className="card-footer">
        <span className="language"><i style={{ background: languageColors[item.language ?? ""] ?? "#737d70" }} />{item.language ?? t("未标注", "Unspecified")}</span>
        <span title={t("总 Star", "Total stars")}><Star size={14} />{count(item.stars, t)}</span>
        <span className="forks" title={t("总 Fork", "Total forks")}><GitFork size={14} />{count(item.forks, t)}</span>
        <span className="growth" title={t("GitHub daily 统计窗口内新增 Star，并非北京时间自然日", "Stars added within GitHub’s daily window, not the Beijing calendar day")}>{item.addedStars === null ? t("新增未提供", "No star change data") : `+${item.addedStars.toLocaleString(locale)} ★`}</span>
      </div>
      <div className="reader-actions">
        <button type="button" className={saved ? "saved" : ""} aria-label={`${saved ? t("取消收藏", "Remove bookmark") : t("稍后看", "Bookmark")} ${item.name}`} aria-pressed={saved} onClick={onSave}><Bookmark size={14} fill={saved ? "currentColor" : "none"} />{saved ? t("已收藏", "Saved") : t("稍后看", "Save for later")}</button>
        <select aria-label={t(`本机反馈 ${item.name}`, `Local feedback for ${item.name}`)} value={feedback ?? ""} onChange={(event) => onFeedback(event.target.value as FeedbackKind | "")}>
          <option value="">{t("反馈（仅本机）", "Feedback (local only)")}</option><option value="useful">{t("有用", "Useful")}</option><option value="not-interested">{t("不感兴趣", "Not interested")}</option><option value="incorrect">{t("简介有误", "Incorrect summary")}</option>
        </select>
      </div>
      {feedback === "incorrect" && <a className="report-link" href={`https://github.com/Wang9977/github-trending/issues/new?${new URLSearchParams({ title: t(`简介问题：${item.name}`, `Summary issue: ${item.name}`), body: t(`项目：${item.url}\n\n当前简介：${item.summary ?? "未生成"}\n\n具体问题及依据：\n`, `Project: ${item.url}\n\nCurrent summary: ${item.summary ?? "None"}\n\nIssue and evidence:\n`) })}`} target="_blank" rel="noreferrer">{t("向维护者反馈（需自行提交）", "Report to maintainers (submit on GitHub)")}<ArrowUpRight size={12} /></a>}
    </article>
  );
}

export default function App() {
  const [locale, setLocale] = useState<Locale>(() => {
    try {
      const saved = localStorage.getItem(LOCALE_KEY);
      return isLocale(saved) ? saved : "zh-CN";
    } catch (failure) {
      console.warn("locale_read_failed", failure);
      return "zh-CN";
    }
  });
  const t = translator(locale);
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
  const [localeError, setLocaleError] = useState(false);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = translator(locale)("开源早报 · GitHub Trending 中文版", "Open Source Daily · GitHub Trending");
  }, [locale]);

  function changeLocale(next: Locale) {
    setLocale(next);
    setShareMessage("");
    try {
      localStorage.setItem(LOCALE_KEY, next);
      setLocaleError(false);
    } catch (failure) {
      console.warn("locale_write_failed", failure);
      setLocaleError(true);
    }
  }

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
  const status = data ? readingStatus(data.snapshot, Boolean(view.date), data.update, locale) : null;
  const topicLabel = (entry: typeof TOPICS[number]) => locale === "en" ? englishTopics[entry.id] : entry.label;
  const historical = Boolean(view.date && data && view.date < data.update.date);
  const stale = snapshot && !sample && !historical && isStale(snapshot.sourceUpdatedAt);
  const fixedPath = selectedTab === "saved" ? null : selectedTab === "weekly" && weekly
    ? snapshotPath(weekly.to, "live", "weekly") : snapshot ? snapshotPath(snapshot.date, view.mode, selectedTab === "all" ? "all" : undefined) : null;
  const activeLoading = selectedTab === "saved" ? false : selectedTab === "weekly" ? weeklyLoading : loading;
  const activeError = view.error || (selectedTab === "saved" ? null : selectedTab === "weekly" ? weeklyError : error);
  const notificationText = data ? {
    accepted: t("微信早报：平台已受理（不代表已读）", "WeChat briefing: accepted by the provider (not a read receipt)"),
    pending: t("微信早报：等待发送", "WeChat briefing: awaiting delivery"),
    disabled: t("微信推送未启用", "WeChat notifications are disabled"),
    sending: t("微信早报发送中", "Sending the WeChat briefing"),
    failed: t("微信发送失败，等待处理", "WeChat delivery failed; awaiting action"),
    unknown: t("微信发送结果待核对", "WeChat delivery status needs verification"),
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
    if (saveLibrary({ ...library, saved })) setShareMessage(exists ? t("已从本机收藏移除", "Bookmark removed") : t("已保存到本机，换设备请导出备份", "Saved to this browser. Export a backup to move it to another device."));
  }

  function setFeedback(item: Repository, kind: FeedbackKind | "") {
    const feedback = { ...library.feedback };
    if (kind) feedback[item.name.toLowerCase()] = kind;
    else delete feedback[item.name.toLowerCase()];
    if (saveLibrary({ ...library, feedback })) setShareMessage(t("反馈已保存到本机；不感兴趣仅影响本站精选，不改动原榜。", "Feedback saved locally. “Not interested” affects highlights only, not the original rankings."));
  }

  function setInterest(id: TopicId, checked: boolean) {
    saveLibrary({ ...library, interests: checked ? [...library.interests, id] : library.interests.filter((entry) => entry !== id) });
  }

  function exportLibrary() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(library, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url; link.download = "opensource-reader-backup.json"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setShareMessage(t("备份已导出；请保管好文件，它包含你的收藏与偏好，不含服务端密钥。", "Backup exported. It contains bookmarks and preferences, not server secrets."));
  }

  async function importLibrary(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      if (file.size > MAX_LIBRARY_BYTES) throw new Error("备份文件不能超过 1 MB");
      const merged = mergeLibrary(library, parseLibrary(await file.text()));
      if (saveLibrary(merged, true)) setShareMessage(t("已合并导入收藏、兴趣和本机反馈；没有上传到服务器。", "Imported and merged locally. Nothing was uploaded."));
    } catch (failure) {
      console.error("reader_import_failed", failure);
      setShareMessage(locale === "zh-CN" && failure instanceof Error ? `导入失败：${failure.message}` : t("导入失败，原有数据保持不变。", "Import failed. Use a valid backup under 1 MB. Existing data was not changed."));
    }
  }

  async function copyLink() {
    if (!fixedPath) return;
    try {
      await navigator.clipboard.writeText(new URL(fixedPath, SITE_URL).href);
      setShareMessage(t("已复制本期固定链接", "Edition permalink copied"));
    } catch (failure) {
      console.error("copy_link_failed", failure);
      setShareMessage(t("复制失败，请长按“本期固定链接”复制", "Could not copy. Copy the edition permalink directly."));
    }
  }

  const localeControl = { locale, onLocaleChange: changeLocale };
  const preferenceNotice = localeError ? t("无法保存语言偏好；本页仍可切换语言。", "Language preference could not be saved, but switching still works on this page.") : "";
  if (selectedTab === "sent" && !view.error) return <BriefingPage date={view.date} demo={sample} {...localeControl} preferenceNotice={preferenceNotice} />;

  return (
    <>
      <header className="site-header"><div className="header-inner">
        <a className="brand" href="/" aria-label={t("开源早报首页", "Open Source Daily home")}><span className="brand-icon"><Terminal size={22} /></span><span><strong>{t("开源早报", "Open Source Daily")}<span className="brand-dot">.</span></strong><small>{t("GITHUB TRENDING · 中文版", "GITHUB TRENDING")}</small></span></a>
        <nav aria-label={t("主导航", "Main navigation")}><a href="/">{t("每日精选", "Daily highlights")}</a><a href="/?tab=weekly">{t("近7日周报", "Weekly roundup")}</a><a href="/?tab=sent">{t("推送档案", "Briefing archive")}</a><a href="#subscriptions">{t("兴趣与订阅", "Subscriptions")}</a></nav>
        <LocaleSwitch {...localeControl} />
        <a className="github-link" href="https://github.com/Wang9977/github-trending" target="_blank" rel="noreferrer"><GitBranch size={16} /><span>GitHub</span></a>
      </div></header>
      <main className="page-shell" id="discover">
        {preferenceNotice && <p className="inline-warning" role="status">{preferenceNotice}</p>}
        <section className="edition-heading">
          <div><p className="eyebrow">{selectedTab === "saved" ? t("仅保存在当前浏览器 · 可导出迁移", "Stored in this browser · Export to transfer") : sample ? t("独立演示 · 非真实排名", "Demo · Sample rankings") : t("每天 3 分钟，发现值得了解的开源项目", "Discover open source projects in three minutes a day")}</p><h1>{selectedTab === "saved" ? t("我的收藏", "My bookmarks") : selectedTab === "weekly" ? t("近7日", "Last 7 days") : snapshot?.date ?? (view.date || t("今日", "Today"))} <span>{selectedTab === "saved" ? "" : selectedTab === "weekly" ? t("开源周报", "Open source roundup") : sample ? t("演示榜单", "Demo rankings") : t("开源早报", "Open Source Daily")}</span></h1></div>
          <div className="edition-actions">
            {fixedPath && <><a href={fixedPath} className="fixed-link">{t("本期固定链接", "Edition permalink")}<ArrowUpRight size={13} /></a><button type="button" className="icon-button" aria-label={t("复制本期链接", "Copy edition link")} onClick={copyLink}><Copy size={16} /></button></>}
          </div>
        </section>
        {shareMessage && <p className="share-result" role="status">{shareMessage}</p>}
        {storageError && <p className="inline-warning" role="alert">{t(storageError, "Browser storage is unavailable or invalid. Check your storage permissions or restore a valid backup.")}</p>}
        <div className={`edition-status ${status?.warning ? "warning" : ""}`} role="status">
          {status?.warning ? <AlertCircle size={15} /> : <span className="status-dot" />}
          <strong>{selectedTab === "saved" ? t(`${library.saved.length} 个本机收藏`, `${library.saved.length} local bookmarks`) : selectedTab === "weekly" ? t("本站归档汇总", "Roundup from our archive") : loading ? t("正在读取榜单", "Loading rankings") : status?.label ?? t("榜单暂不可用", "Rankings unavailable")}</strong>
          <span>{selectedTab === "saved" ? t("不依赖登录，不等于跨设备自动同步", "No sign-in or automatic sync across devices") : selectedTab === "weekly" ? weekly ? t(`${weekly.from} 至 ${weekly.to} · 已有 ${weekly.availableDays}/7 天数据`, `${weekly.from} to ${weekly.to} · ${weekly.availableDays}/7 days available`) : t("按出现天数汇总，不是 GitHub 周榜", "Grouped by days listed, not GitHub’s weekly ranking") : snapshot ? t(`${items.length} 个项目 · 原始排名保留`, `${items.length} projects · Original ranks retained`) : t("每日 08:45 准备 · 09:00 微信早报", "Prepared at 08:45 · WeChat briefing at 09:00 Beijing time")}</span>
        </div>
        {status?.warning && selectedTab !== "saved" && selectedTab !== "weekly" && <p className="state-explanation">{status.message}</p>}
        {stale && selectedTab !== "saved" && selectedTab !== "weekly" && <p className="inline-warning"><AlertCircle size={14} />{t("源数据已超过 12 小时，请留意榜单日期和来源时间。", "Source data is over 12 hours old. Check the edition and source timestamps.")}</p>}
        <div className="reading-tabs" role="tablist" aria-label={t("阅读方式", "Reading view")}>
          {([["highlights", view.date ? t("本期精选", "Edition highlights") : t("今日精选", "Today’s highlights")], ["all", t("完整原榜", "Full rankings")], ["saved", t(`收藏 ${library.saved.length}`, `Saved ${library.saved.length}`)], ["weekly", t("近7日周报", "Weekly roundup")]] as const).map(([id, label]) =>
            <button type="button" role="tab" aria-selected={selectedTab === id} key={id} onClick={() => navigate(view.date, id)}>{label}</button>)}
        </div>
        <div className="toolbar">
          <div className="search-field"><Search size={17} /><input type="search" aria-label={t("搜索项目", "Search projects")} placeholder={t("搜索项目、用途或中文简介", "Search projects or descriptions")} value={query} onChange={(event) => setQuery(event.target.value)} />{query && <button type="button" aria-label={t("清空搜索", "Clear search")} onClick={() => setQuery("")}><X size={14} /></button>}</div>
          <div className="select-field"><select aria-label={t("当前榜单语言筛选", "Filter by programming language")} value={language} onChange={(event) => setLanguage(event.target.value)}><option value="all">{t("全部语言", "All languages")}</option>{languages.map((entry) => <option key={entry}>{entry}</option>)}</select><ChevronDown size={13} /></div>
          {selectedTab !== "saved" && <div className="select-field date-select"><CalendarDays size={14} /><select aria-label={t("选择快照日期", "Select edition date")} value={view.date} onChange={(event) => navigate(event.target.value)}><option value="">{sample ? t("最新演示", "Latest demo") : selectedTab === "weekly" ? t("最近7日", "Last 7 days") : t("最新榜单", "Latest rankings")}</option>{view.date && !dates.includes(view.date) && <option value={view.date}>{view.date}</option>}{dates.map((entry) => <option key={entry} value={entry}>{entry}</option>)}</select><ChevronDown size={13} /></div>}
          <button type="button" className="icon-button refresh-button" aria-label={t("重新加载榜单", "Reload rankings")} disabled={loading} onClick={() => setRefresh((value) => value + 1)}><RefreshCw size={16} className={loading ? "spinning" : ""} /></button>
        </div>
        <div className="topic-filter"><label htmlFor="topic-filter">{t("用途", "Topic")}</label><select id="topic-filter" value={topic} onChange={(event) => setTopic(event.target.value)}><option value="all">{t("全部用途", "All topics")}</option>{TOPICS.map((entry) => <option key={entry.id} value={entry.id}>{topicLabel(entry)}</option>)}</select><span>{t("根据资料关键词归类，可能不完整", "Keyword-based tags may be incomplete")}</span></div>
        <div className="list-meta"><span>{selectedTab === "highlights" ? t(`本站精选 ${filtered.length} 项 · 非 GitHub 推荐排名`, `${filtered.length} editorial picks · Not an official GitHub ranking`) : selectedTab === "weekly" ? t(`本周汇总 ${filtered.length} 项 · 按出现天数排序`, `${filtered.length} projects · Ordered by days listed`) : t(`找到 ${filtered.length} 个项目 · ${selectedTab === "all" ? "保留原始顺序" : "本机保存顺序"}`, `${filtered.length} projects · ${selectedTab === "all" ? "Original order" : "Bookmark order"}`)}</span><span>{selectedTab === "highlights" && library.interests.length ? t("已应用本机兴趣", "Local interests applied") : t("原榜名次见卡片", "Original ranks on cards")}</span></div>
        {language !== "all" && <p className="filter-note">{t(`仅筛选当前全语言榜单，不代表 ${language} 专属榜单。`, `This filters the current list, not GitHub’s separate ${language} ranking.`)}</p>}
        {activeLoading ? <div className="projects-grid" aria-busy="true" aria-label={t("正在加载榜单", "Loading rankings")}>{Array.from({ length: 4 }, (_, index) => <div className="skeleton-card" key={index}><div /><div /><div /></div>)}</div> :
          activeError ? <div className="empty-state" role="alert"><AlertCircle size={28} /><h2>{t("暂时没能取得榜单", "Could not load the rankings")}</h2><p>{t(activeError, view.error ? "This link has an invalid date or view." : "The requested edition is unavailable.")}</p><p>{t("不会自动用其他日期或演示数据替代。", "No other date or demo data will be substituted.")}</p><a className="primary-button" href="/">{t("返回今日榜单", "Back to today’s rankings")}</a>{!view.error && <button type="button" onClick={() => setRefresh((value) => value + 1)}>{t("重新尝试", "Try again")}</button>}</div> :
            filtered.length ? <div className="projects-grid">{filtered.map((item) => {
              const saved = library.saved.find((entry) => entry.project.name.toLowerCase() === item.name.toLowerCase());
              const week = weekly?.items.find((entry) => entry.project.name.toLowerCase() === item.name.toLowerCase());
              const date = selectedTab === "saved" ? saved?.date ?? "" : selectedTab === "weekly" ? week?.lastDate ?? "" : snapshot?.date ?? "";
              return <ProjectCard key={item.name} item={item} locale={locale} saved={Boolean(saved)} feedback={library.feedback[item.name.toLowerCase()]}
                onSave={() => toggleSaved(item, date)} onFeedback={(kind) => setFeedback(item, kind)}
                context={selectedTab === "saved" ? t(`收藏自 ${date} 的快照；原榜名次不代表今日排名`, `Saved from ${date}; rank is from that edition`) : selectedTab === "weekly" ? t(`本周出现 ${week?.appearances} 天 · 最佳原榜 #${week?.bestRank} · 最近 ${date}`, `Listed ${week?.appearances} days · Best original rank #${week?.bestRank} · Last seen ${date}`) : undefined} />;
            })}</div> :
              <div className="empty-state"><Search size={28} /><h2>{selectedTab === "saved" ? t("还没有匹配的收藏", "No matching bookmarks") : t("没有匹配的项目", "No matching projects")}</h2><p>{selectedTab === "saved" ? t("在项目卡片点击“稍后看”，内容会保存在当前浏览器。", "Use “Save for later” on a project card to bookmark it in this browser.") : t("试试其他关键词、用途或语言；兴趣偏好可在下方调整。", "Try other keywords, topics or languages, or adjust your interests below.")}</p><button type="button" className="primary-button" onClick={() => { setQuery(""); setLanguage("all"); setTopic("all"); }}>{t("清除筛选", "Clear filters")}</button></div>}
        {!activeLoading && !activeError && <p className="list-end">{t(`已展示 ${filtered.length} 个项目。用途标签基于文本规则，不代表质量背书。`, `Showing ${filtered.length} projects. Keyword-based tags are not endorsements.`)}</p>}
        {snapshot && selectedTab !== "saved" && selectedTab !== "weekly" && <details className="source-details"><summary>{t("本期数据与更新说明", "Edition data and updates")}<ChevronDown size={14} /></summary><div>
          <p>{status?.message}</p>
          <p>{t("源数据：", "Source: ")}{time(snapshot.sourceUpdatedAt, locale)} · {t("本站读取：", "Fetched: ")}{snapshot.fetchedAt ? time(snapshot.fetchedAt, locale) : t("演示无采集", "Not fetched for demo")} · {t("中文发布：", "Chinese edition published: ")}{snapshot.publishedAt ? time(snapshot.publishedAt, locale) : t("尚未发布", "Not yet published")}{t("（北京时间）", " (Beijing time)")}</p>
          {!sample && <p>{historical ? t("你正在阅读历史快照，以下通知状态为今日运行情况。", "You’re viewing a historical snapshot; the notification status below is for today. ") : ""}{notificationText}</p>}
          <p>{t("这里是每日快照，不是实时榜单。部分简介由模型依据公开资料整理，请结合来源判断。", "This is a daily snapshot, not a live ranking. English mode shows the original description where available. Chinese summaries are based on public sources.")}</p>
        </div></details>}
        <section className="reader-settings" id="subscriptions"><h2>{t("兴趣、订阅与本机数据", "Interests, subscriptions and local data")}</h2><p>{t("兴趣只影响本站精选和你复制的 RSS 内容，不改变原榜，也不会改变现有微信接收人。反馈仅存在本机，不会自动发送给作者。", "Interests shape highlights and your RSS feed, not the original rankings or WeChat recipients. Feedback stays in this browser unless you submit it separately.")}</p>
          <div className="interest-options">{TOPICS.map((entry) => <label key={entry.id}><input type="checkbox" checked={library.interests.includes(entry.id)} onChange={(event) => setInterest(entry.id, event.target.checked)} />{topicLabel(entry)}</label>)}</div>
          <div className="subscription-links"><a href={`/api/feed?period=daily${library.interests.length ? `&topics=${library.interests.join(",")}` : ""}`} target="_blank" rel="noreferrer">{t("按兴趣订阅日更 RSS", "Daily RSS for your interests (Chinese)")}<ArrowUpRight size={13} /></a><a href={`/api/feed?period=weekly${library.interests.length ? `&topics=${library.interests.join(",")}` : ""}`} target="_blank" rel="noreferrer">{t("按兴趣订阅周报 RSS", "Weekly RSS for your interests (Chinese)")}<ArrowUpRight size={13} /></a></div>
          <p>{t("将 RSS 链接复制到阅读器即可订阅。周报汇总最近 7 日本站已有数据，不是 GitHub 官方周榜；每自然周使用同一订阅条目，周内更新内容，不额外发送微信。", "Copy a feed URL into an RSS reader to subscribe. The roundup uses this site’s last seven days of data, not GitHub’s official weekly ranking. The feed updates one entry per calendar week and does not send extra WeChat messages.")}</p>
          <div className="backup-actions"><button type="button" onClick={exportLibrary}><Download size={14} />{t("导出收藏与偏好", "Export bookmarks and preferences")}</button><label>{t("导入合并备份", "Import and merge backup")}<input type="file" accept=".json,application/json" aria-label={t("导入收藏备份", "Import bookmark backup")} onChange={importLibrary} /></label></div>
          <p>{t("换手机或浏览器：先导出 JSON，再在另一设备导入合并。无账号、不会自动云同步；清理浏览器数据可能丢失收藏。导入仅支持本站格式（最多 1 MB / 500 项）。", "To move your data, export JSON and import it on the other device or browser. There is no account or cloud sync, and clearing browser data may remove bookmarks. Import accepts only this site’s format (up to 1 MB or 500 items).")}</p>
        </section>
        <section className="about-panel" id="about-data"><Terminal size={22} /><div><h2>{t("开源无国界，发现无门槛。", "Find open source projects worth exploring")}</h2><p>{t("08:45 准备中文榜单，09:00 触发微信早报。上游数据与消息投递可能延迟；失败时保留已有榜单，不伪造今日内容。", "The Chinese rankings are prepared at 08:45 and the WeChat briefing starts at 09:00 Beijing time. Source data and delivery may be delayed. If an update fails, the previous edition stays available.")}</p><div className="about-links"><a href={SOURCE_PAGE} target="_blank" rel="noreferrer">{t("数据来源", "Data source")}<ArrowUpRight size={12} /></a><a href="https://github.com/trending?since=daily" target="_blank" rel="noreferrer">{t("GitHub 原榜", "GitHub Trending")}<ArrowUpRight size={12} /></a></div></div></section>
        <p className="schedule-note"><Clock3 size={14} />{t("下次计划推送：", "Next scheduled briefing: ")}{time(nextUpdate(), locale)}{t(" 北京时间；触发不等于手机已送达。", " Beijing time. Scheduling does not confirm delivery.")}</p>
      </main>
      <footer className="site-footer"><span>{t("开源早报 · 为好奇心而构建", "Open Source Daily · Built for curious developers")}</span><a href="/?tab=sent">{t("实际推送档案", "Briefing archive")}</a><a href={sample ? "/" : "/?mode=demo"}>{sample ? t("返回真实榜单", "Back to live rankings") : t("查看独立演示", "View demo")}</a><a href="https://github.com/Wang9977/github-trending" target="_blank" rel="noreferrer">{t("开源代码", "Source code")}<GitBranch size={13} /></a></footer>
    </>
  );
}
