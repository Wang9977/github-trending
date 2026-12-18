import { AppError, isRecord, validDate } from "./data";
import { isTopic } from "./discovery";
import type { TopicId } from "./discovery";
import type { Repository } from "./types";

export type FeedbackKind = "useful" | "not-interested" | "incorrect";
export interface SavedProject { project: Repository; date: string; savedAt: string }
export interface ReaderLibrary {
  version: 1;
  saved: SavedProject[];
  interests: TopicId[];
  feedback: Record<string, FeedbackKind>;
}

export const LIBRARY_KEY = "opensource-daily-reader-v1";
export const MAX_LIBRARY_BYTES = 1_000_000;
export const emptyLibrary = (): ReaderLibrary => ({ version: 1, saved: [], interests: [], feedback: {} });

function isName(value: unknown): value is string {
  return typeof value === "string" && value.length <= 200 && /^[\w.-]+\/[\w.-]+$/.test(value) &&
    value.split("/").every((part) => part !== "." && part !== "..");
}

function readProject(value: unknown): Repository {
  if (!isRecord(value) || !isName(value.name) || value.url !== `https://github.com/${value.name}` ||
      typeof value.description !== "string" || value.description.length > 10_000 ||
      !(value.summary === null || (typeof value.summary === "string" && value.summary.length <= 1000)) ||
      !["editorial", "generated", "original", "pending"].includes(String(value.summaryKind)) ||
      !(value.language === null || typeof value.language === "string" && value.language.length <= 100) ||
      !Number.isInteger(value.rank) || Number(value.rank) < 1 || Number(value.rank) > 100) {
    throw new AppError("收藏文件包含无效项目，请使用本站导出的备份", 400);
  }
  for (const key of ["stars", "forks", "addedStars"]) {
    if (value[key] !== null && (!Number.isSafeInteger(value[key]) || Number(value[key]) < 0)) {
      throw new AppError("收藏文件的统计字段无效", 400);
    }
  }
  if (value.summarySource !== undefined && value.summarySource !== "readme" && value.summarySource !== "description") {
    throw new AppError("收藏资料来源无效", 400);
  }
  if (value.summaryLimited !== undefined && typeof value.summaryLimited !== "boolean") {
    throw new AppError("收藏资料状态无效", 400);
  }
  return {
    name: value.name, url: value.url, description: value.description, summary: value.summary,
    summaryKind: value.summaryKind as Repository["summaryKind"],
    rank: Number(value.rank), language: value.language, stars: value.stars as number | null,
    forks: value.forks as number | null, addedStars: value.addedStars as number | null,
    summarySource: value.summarySource, summaryLimited: value.summaryLimited,
  };
}

export function parseLibrary(text: string): ReaderLibrary {
  if (new TextEncoder().encode(text).length > MAX_LIBRARY_BYTES) throw new AppError("备份文件不能超过 1 MB", 400);
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new AppError("备份文件不是有效的 JSON", 400); }
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.saved) || value.saved.length > 500 ||
      !Array.isArray(value.interests) || !value.interests.every((topic) => typeof topic === "string" && isTopic(topic)) ||
      !isRecord(value.feedback) || Object.keys(value.feedback).length > 1000) {
    throw new AppError("备份版本或内容无效，未修改本机数据", 400);
  }
  const saved = value.saved.map((entry: unknown): SavedProject => {
    if (!isRecord(entry) || typeof entry.date !== "string" || !validDate(entry.date) ||
        typeof entry.savedAt !== "string" || !Number.isFinite(Date.parse(entry.savedAt))) {
      throw new AppError("备份收藏日期无效", 400);
    }
    return { project: readProject(entry.project), date: entry.date, savedAt: entry.savedAt };
  });
  if (new Set(saved.map((entry) => entry.project.name.toLowerCase())).size !== saved.length) {
    throw new AppError("备份文件含重复收藏", 400);
  }
  const feedback: Record<string, FeedbackKind> = {};
  for (const [name, kind] of Object.entries(value.feedback)) {
    if (!isName(name) || !["useful", "not-interested", "incorrect"].includes(String(kind))) {
      throw new AppError("备份反馈内容无效", 400);
    }
    feedback[name.toLowerCase()] = kind as FeedbackKind;
  }
  return { version: 1, saved, interests: [...new Set(value.interests)] as TopicId[], feedback };
}

export function mergeLibrary(current: ReaderLibrary, incoming: ReaderLibrary): ReaderLibrary {
  const saved = new Map(current.saved.map((entry) => [entry.project.name.toLowerCase(), entry]));
  for (const entry of incoming.saved) {
    const key = entry.project.name.toLowerCase();
    const old = saved.get(key);
    if (!old || Date.parse(old.savedAt) < Date.parse(entry.savedAt)) saved.set(key, entry);
  }
  const merged: ReaderLibrary = {
    version: 1, saved: [...saved.values()].sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt)),
    interests: [...new Set([...current.interests, ...incoming.interests])],
    feedback: { ...current.feedback, ...incoming.feedback },
  };
  return parseLibrary(JSON.stringify(merged));
}
