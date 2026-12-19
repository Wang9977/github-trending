import { validDate } from "./data";
import type { Mode, Snapshot, UpdateStatus } from "./types";

export type FeedTab = "highlights" | "all" | "saved" | "weekly" | "sent";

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

export function readingStatus(snapshot: Snapshot, pinned: boolean, update: UpdateStatus) {
  if (snapshot.source === "demo") return { label: "演示数据", message: "排名、日期与统计均为示例，不是真实榜单。", warning: true };
  if (pinned && snapshot.date < update.date) return { label: "历史榜单", message: "固定日期快照，不随今日更新变化。", warning: false };
  if (snapshot.status === "preview") return { label: "原文预览", message: "中文榜单尚未发布，以下为上游原始资料，不是完整中文早报。", warning: true };
  if (snapshot.date !== update.date) return {
    label: update.state === "updating" ? "今日更新中" : update.state === "scheduled" ? "等待今日更新" : "今日更新延迟",
    message: `当前保留 ${snapshot.date} 的完整榜单，不代表今日数据。`, warning: true,
  };
  return { label: "今日已更新", message: "保留原始排名，中文简介依据项目公开资料整理。", warning: false };
}
