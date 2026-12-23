import type { TopicId } from "./discovery";
import type { Repository } from "./types";

export type Locale = "zh-CN" | "en";
export type Translate = (zh: string, en: string) => string;
export const LOCALE_KEY = "opensource-daily-locale";

export function isLocale(value: unknown): value is Locale {
  return value === "zh-CN" || value === "en";
}

export function translator(locale: Locale): Translate {
  return (zh, en) => locale === "en" ? en : zh;
}

export const englishTopics: Record<TopicId, string> = {
  ai: "AI & agents", "ai-agent": "AI Agent projects", devtools: "Developer productivity",
  web: "Frontend & design", backend: "Backend & data", learning: "Learning resources",
  security: "Security tools", other: "Other projects",
};

export function displayDescription(item: Repository, locale: Locale) {
  return locale === "en" && item.description.trim()
    ? { text: item.description, original: true }
    : { text: item.summary, original: false };
}
