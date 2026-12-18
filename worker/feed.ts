import { AppError, SITE_URL, snapshotPath } from "../shared/data";
import { TOPICS, decorateSnapshot, isTopic, selectHighlights, shiftDate, topicsFor, weeklyReport } from "../shared/discovery";
import type { TopicId } from "../shared/discovery";
import type { Snapshot } from "../shared/types";

function xml(text: string): string {
  return text.replace(/[<>&"']/g, (character) => ({
    "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;",
  })[character] ?? character).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}

export function parseTopics(value: string | null): TopicId[] {
  if (!value) return [];
  const values = [...new Set(value.split(","))];
  if (!values.every(isTopic)) throw new AppError("订阅用途无效", 400);
  return values;
}

export function renderFeed(snapshots: Snapshot[], period: string, interests: TopicId[], end: string): string {
  if (period !== "daily" && period !== "weekly") throw new AppError("订阅周期无效", 400);
  const matches = (item: Snapshot["items"][number]) =>
    !interests.length || topicsFor(item).some((topic) => interests.includes(topic));
  const editions = period === "daily" ? snapshots.filter((snapshot) => snapshot.date >= shiftDate(end, -6)).map((snapshot) => ({
    date: snapshot.date,
    title: `开源早报｜${snapshot.date}`,
    items: selectHighlights(decorateSnapshot(snapshot, snapshots).items.filter(matches)),
    published: snapshot.publishedAt ?? snapshot.sourceUpdatedAt,
    link: new URL(snapshotPath(snapshot.date, "live", "all"), SITE_URL).href,
    note: "本站精选，非 GitHub 原榜排名。点击查看当期完整榜单。",
  })) : [{
    date: end, title: `开源周报｜${end} 截止的近7日`,
    items: weeklyReport(snapshots, end).items.map((entry) => entry.project).filter(matches).slice(0, 10),
    published: snapshots[0]?.publishedAt ?? snapshots[0]?.sourceUpdatedAt ?? `${end}T01:00:00Z`,
    link: new URL(snapshotPath(end, "live", "weekly"), SITE_URL).href,
    note: `近7日本站归档汇总，共有${weeklyReport(snapshots, end).availableDays}天数据；不是 GitHub 周榜。`,
  }];
  const label = interests.length ? interests.map((id) => TOPICS.find((topic) => topic.id === id)?.label).join("、") : "全部用途";
  const weekStart = shiftDate(end, -((new Date(`${end}T00:00:00Z`).getUTCDay() + 6) % 7));
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>${xml(`开源早报 · ${period === "weekly" ? "周报" : "日更"} · ${label}`)}</title>
<link>${xml(SITE_URL)}</link><description>按公开资料关键词筛选的中文开源早报，不是个性化微信订阅。</description><language>zh-CN</language>
${editions.filter((edition) => edition.items.length).map((edition) => {
    const content = `<p>${xml(edition.note)}</p>${edition.items.map((item) =>
      `<h3>${xml(item.name)}</h3><p>${xml(item.summary ?? item.description)}${item.summaryLimited ? "（资料有限）" : ""}</p>`).join("")}<p><a href="${xml(edition.link)}">查看完整内容</a></p>`;
    return `<item><title>${xml(edition.title)}</title><link>${xml(edition.link)}</link><guid isPermaLink="false">${xml(`${period}:${period === "weekly" ? weekStart : edition.date}:${[...interests].sort().join(",")}`)}</guid><pubDate>${new Date(edition.published).toUTCString()}</pubDate><description>${xml(content)}</description></item>`;
  }).join("\n")}</channel></rss>`;
}
