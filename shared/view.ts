import { snapshotPath, validDate } from "./data";
import type { Mode, Snapshot, TrendingResponse, UpdateStatus, WeeklyResponse } from "./types";
import { translator } from "./locale";
import type { Locale } from "./locale";

export type FeedTab = "highlights" | "all" | "saved" | "weekly" | "sent";

export function sentBriefingPermalink(tab: FeedTab, data: TrendingResponse | null): string | null {
  if ((tab !== "highlights" && tab !== "all") || !data?.hasSentBriefing ||
      data.snapshot.source !== "community" || data.snapshot.status !== "published") return null;
  return snapshotPath(data.snapshot.date, "live", "sent");
}

export function editionPermalink(tab: FeedTab, mode: Mode, snapshot?: Snapshot, weekly?: WeeklyResponse | null): string | null {
  if (tab === "weekly") return weekly ? snapshotPath(weekly.to, "live", "weekly") : null;
  if (tab === "saved" || tab === "sent" || !snapshot || snapshot.status === "preview") return null;
  return snapshotPath(snapshot.date, mode, tab === "all" ? "all" : undefined);
}

export function readView(search: string): { mode: Mode; date: string; tab: FeedTab; error: string | null } {
  const params = new URLSearchParams(search);
  const mode = params.get("mode") ?? "live";
  const date = params.get("date") ?? "";
  const tab = params.get("tab") ?? "highlights";
  const error = mode !== "demo" && mode !== "live" ? "链接中的模式无效，请返回今日榜单。" :
    date && !validDate(date) ? "链接中的日期无效，请返回今日榜单。" :
      !["highlights", "all", "saved", "weekly", "sent"].includes(tab) ? "链接中的阅读视图无效。" : null;
  return { mode: mode === "demo" ? "demo" : "live", date,
    tab: (["highlights", "all", "saved", "weekly", "sent"].includes(tab) ? tab : "highlights") as FeedTab, error };
}

export function readingStatus(snapshot: Snapshot, pinned: boolean, update: UpdateStatus, locale: Locale = "zh-CN") {
  const t = translator(locale);
  if (snapshot.source === "demo") return { label: t("演示数据", "Demo data"), message: t("排名、日期与统计均为示例，不是真实榜单。", "Ranks, dates and statistics are examples, not live rankings."), warning: true };
  if (pinned && snapshot.date < update.date) return { label: t("历史榜单", "Historical rankings"), message: t("固定日期快照，不随今日更新变化。", "This dated snapshot does not change with today's update."), warning: false };
  if (snapshot.status === "preview") return { label: t("原文预览", "Source preview"), message: t("中文榜单尚未发布，以下为上游原始资料，不是完整中文早报。", "The Chinese edition is not published yet; this is a preview of the source data."), warning: true };
  if (snapshot.date !== update.date) return {
    label: update.state === "updating" ? t("今日更新中", "Updating today's edition") : update.state === "scheduled" ? t("等待今日更新", "Awaiting today's update") : t("今日更新延迟", "Today's update is delayed"),
    message: t(`当前保留 ${snapshot.date} 的完整榜单，不代表今日数据。`, `Showing the complete edition from ${snapshot.date}, not today's data.`), warning: true,
  };
  return { label: t("今日已更新", "Updated today"), message: t("保留原始排名，中文简介依据项目公开资料整理。", "Original ranks are retained. Chinese summaries are based on public project material."), warning: false };
}
