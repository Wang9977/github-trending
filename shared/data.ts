import type { Repository, Snapshot } from "./types";

export const SOURCE_URL =
  "https://raw.githubusercontent.com/isboyjc/github-trending-api/main/data/daily/all.json";
export const SOURCE_PAGE = "https://github.com/isboyjc/github-trending-api";
export const MAX_SOURCE_AGE_MS = 12 * 60 * 60 * 1000;
export const SITE_URL = "https://github-trending-cn.491988016.workers.dev/";

export class AppError extends Error {
  constructor(message: string, public readonly status = 502) {
    super(message);
    this.name = "AppError";
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseCount(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" && typeof value !== "number") {
    throw new AppError("上游榜单的数值字段格式异常");
  }
  const text = String(value).trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) {
    throw new AppError("上游榜单的数值字段格式异常");
  }
  const number = Number(text.replaceAll(",", ""));
  if (!Number.isSafeInteger(number) || number < 0) {
    throw new AppError("上游榜单的数值超出有效范围");
  }
  return number;
}

export function beijingDate(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isStale(timestamp: string, now = Date.now()): boolean {
  return now - new Date(timestamp).getTime() > MAX_SOURCE_AGE_MS;
}

export function validSummary(summary: unknown): summary is string {
  if (typeof summary !== "string") return false;
  const length = [...summary.trim()].length;
  const chinese = summary.match(/\p{Script=Han}/gu)?.length ?? 0;
  return length >= 12 && length <= 180 && chinese / length >= 0.2;
}

export function needsReadme(description: string): boolean {
  const text = description.trim();
  const chinese = text.match(/\p{Script=Han}/gu)?.length ?? 0;
  return chinese > 0 ? chinese < 35 : text.length < 100 || text.split(/\s+/).length < 14;
}

export function snapshotPath(date: string, mode = "live", tab?: "all" | "weekly" | "sent"): string {
  if (!validDate(date)) throw new AppError("日期格式无效", 400);
  const params = new URLSearchParams(mode === "demo" ? { mode, date } : { date });
  if (tab) params.set("tab", tab);
  return `/?${params}`;
}

export function normalizeFeed(input: unknown, now = new Date()): Snapshot {
  if (!isRecord(input) || typeof input.pubDate !== "string" || !Array.isArray(input.items)) {
    throw new AppError("上游榜单结构异常，无法读取");
  }
  const timestamp = new Date(input.pubDate);
  if (!Number.isFinite(timestamp.getTime()) || timestamp.getTime() > now.getTime() + 300_000) {
    throw new AppError("上游榜单时间无效");
  }
  if (input.items.length === 0 || input.items.length > 100) {
    throw new AppError("上游榜单项目数量异常");
  }
  const names = new Set<string>();
  const items: Repository[] = input.items.map((item: unknown, index: number) => {
    if (!isRecord(item) || typeof item.title !== "string" ||
        !/^[\w.-]+\/[\w.-]+$/.test(item.title) ||
        item.url !== `https://github.com/${item.title}` ||
        (item.description !== undefined && item.description !== null && typeof item.description !== "string") ||
        (item.language !== undefined && item.language !== null && typeof item.language !== "string")) {
      throw new AppError(`上游榜单第 ${index + 1} 个项目格式异常`);
    }
    const key = item.title.toLowerCase();
    if (names.has(key)) throw new AppError("上游榜单包含重复项目");
    names.add(key);
    const description = typeof item.description === "string" ? item.description.trim() : "";
    const originalChinese = validSummary(description);
    return {
      rank: index + 1,
      name: item.title,
      url: item.url,
      description,
      summary: originalChinese ? description : null,
      summaryKind: originalChinese ? "original" : "pending",
      language: typeof item.language === "string" ? item.language.trim() || null : null,
      stars: parseCount(item.stars),
      forks: parseCount(item.forks),
      addedStars: parseCount(item.addStars),
    };
  });
  return {
    date: beijingDate(timestamp),
    sourceUpdatedAt: timestamp.toISOString(),
    fetchedAt: now.toISOString(),
    publishedAt: null,
    source: "community",
    status: "preview",
    items,
  };
}

export function filterRepositories(items: Repository[], query: string, language: string): Repository[] {
  const text = query.trim().toLocaleLowerCase();
  return items.filter((item) =>
    (language === "all" || item.language === language) &&
    `${item.name} ${item.summary ?? ""} ${item.description}`.toLocaleLowerCase().includes(text),
  );
}

export function nextUpdate(now = new Date()): string {
  const today = new Date(`${beijingDate(now)}T09:00:00+08:00`);
  if (today.getTime() <= now.getTime()) today.setTime(today.getTime() + 86_400_000);
  return today.toISOString();
}
