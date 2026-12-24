import assert from "node:assert/strict";
import test from "node:test";
import { demoSnapshot } from "../shared/demo";
import { editionPermalink, readView, readingStatus, sentBriefingPermalink } from "../shared/view";
import { needsReadme, snapshotPath, validSummary } from "../shared/data";
import type { Snapshot, UpdateStatus } from "../shared/types";
import { displayDescription, englishTopics, isLocale } from "../shared/locale";

const demo = demoSnapshot();
assert.ok(demo);
const snapshot: Snapshot = { ...demo, source: "community", status: "published", date: "2026-12-18" };
const update: UpdateStatus = { date: "2026-12-18", state: "ready", notification: "accepted" };

test("short or slogan descriptions require README evidence, detailed descriptions do not", () => {
  for (const text of ["", "OpenAI Plugins", "Real skills for real engineers", "好用的开发工具"]) assert.ok(needsReadme(text), text);
  assert.equal(needsReadme("A local Python package manager that installs dependencies, creates reproducible virtual environments and locks package versions for application projects."), false);
  assert.equal(needsReadme("这是一个帮助开发者管理项目依赖的工具，可以创建独立的虚拟环境并锁定依赖版本，让团队使用一致的环境开发和部署项目。"), false);
});

test("short factual Chinese summaries are valid without enforcing 40 characters", () => {
  assert.ok(validSummary("用于管理 Python 依赖和虚拟环境的命令行工具。"));
  assert.equal(validSummary("A".repeat(80)), false);
  assert.equal(validSummary("未知"), false);
  assert.equal(validSummary("中".repeat(181)), false);
});

test("fixed dates round-trip and explicit demo routes do not contaminate live links", () => {
  assert.equal(snapshotPath("2026-12-18"), "/?date=2026-12-18");
  assert.equal(snapshotPath("2026-12-18", "live", "all"), "/?date=2026-12-18&tab=all");
  assert.deepEqual(readView("?date=2026-12-18"), { mode: "live", date: "2026-12-18", tab: "highlights", error: null });
  assert.equal(readView("?date=2026-12-18&tab=weekly").tab, "weekly");
  assert.ok(readView("?tab=invalid").error);
  assert.equal(snapshotPath("2026-12-14", "demo"), "/?mode=demo&date=2026-12-14");
  assert.equal(readView("?mode=demo").mode, "demo");
  assert.ok(readView("?mode=unknown").error);
  assert.ok(readView("?date=2026-02-30").error);
  assert.throws(() => snapshotPath("javascript:invalid"));
});

test("historical snapshots never display today's failures or stale warnings as their own state", () => {
  const historical = { ...snapshot, date: "2026-12-16" };
  const status = readingStatus(historical, true, { ...update, state: "delayed" });
  assert.equal(status.label, "历史榜单");
  assert.equal(status.warning, false);
});

test("today ready, old data, preview and demo are clearly distinguished", () => {
  assert.equal(readingStatus(snapshot, false, update).label, "今日已更新");
  const old = { ...snapshot, date: "2026-12-17" };
  assert.equal(readingStatus(old, false, { ...update, state: "updating" }).label, "今日更新中");
  assert.equal(readingStatus(old, false, { ...update, state: "scheduled" }).label, "等待今日更新");
  assert.match(readingStatus(old, false, { ...update, state: "delayed" }).message, /2026-12-17/);
  assert.equal(readingStatus({ ...snapshot, status: "preview" }, false, update).label, "原文预览");
  assert.equal(readingStatus({ ...snapshot, source: "demo" }, false, update).label, "演示数据");
});

test("English mode uses original project descriptions and keeps Chinese summaries as fallback", () => {
  const project = { ...snapshot.items[0], description: "Original repository description", summary: "项目中文摘要" };
  assert.deepEqual(displayDescription(project, "en"), { text: project.description, original: true });
  assert.deepEqual(displayDescription(project, "zh-CN"), { text: project.summary, original: false });
  assert.deepEqual(displayDescription({ ...project, description: "  " }, "en"), { text: project.summary, original: false });
  assert.equal(englishTopics["ai-agent"], "AI Agent projects");
  assert.equal(isLocale("en"), true);
  assert.equal(isLocale("invalid"), false);
});

test("English reading status preserves the same snapshot warning rules", () => {
  assert.equal(readingStatus(snapshot, false, update, "en").label, "Updated today");
  const older = { ...snapshot, date: "2026-12-17" };
  assert.equal(readingStatus(older, true, update, "en").label, "Historical rankings");
  assert.equal(readingStatus(older, false, { ...update, state: "delayed" }, "en").warning, true);
});

test("edition permalinks require a published snapshot, demo, or loaded weekly report", () => {
  assert.equal(editionPermalink("all", "live", { ...snapshot, status: "preview" }), null);
  assert.equal(editionPermalink("highlights", "live", { ...snapshot, status: "preview" }), null);
  assert.equal(editionPermalink("all", "live", snapshot), "/?date=2026-12-18&tab=all");
  assert.equal(editionPermalink("all", "demo", demo), `/?mode=demo&date=${demo.date}&tab=all`);
  assert.equal(editionPermalink("saved", "live", snapshot), null);
  assert.equal(editionPermalink("weekly", "live", snapshot, null), null);
  assert.equal(editionPermalink("weekly", "live", snapshot, {
    from: "2026-12-11", to: "2026-12-17", availableDays: 2, items: [],
  }), "/?date=2026-12-17&tab=weekly");
});

test("the briefing shortcut keeps the displayed date and only appears on eligible ranking views", () => {
  const response = { snapshot, lastRun: null, summaryConfigured: true, update, hasSentBriefing: true };
  for (const tab of ["highlights", "all"] as const) {
    assert.equal(sentBriefingPermalink(tab, response), "/?date=2026-12-18&tab=sent");
  }
  for (const tab of ["saved", "weekly", "sent"] as const) {
    assert.equal(sentBriefingPermalink(tab, response), null);
  }
  assert.equal(sentBriefingPermalink("all", { ...response, hasSentBriefing: false }), null);
  assert.equal(sentBriefingPermalink("all", { ...response, snapshot: demo }), null);
  assert.equal(sentBriefingPermalink("all", { ...response, snapshot: { ...snapshot, status: "preview" } }), null);
  assert.equal(sentBriefingPermalink("all", null), null);
});
