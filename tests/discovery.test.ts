import assert from "node:assert/strict";
import test from "node:test";
import { demoSnapshot } from "../shared/demo";
import {
  decorateSnapshot, discoveryLabel, selectHighlights, shiftDate, topicsFor, weeklyReport,
} from "../shared/discovery";
import { parseTopics, renderFeed } from "../worker/feed";
import type { Repository, Snapshot } from "../shared/types";

const demo = demoSnapshot();
assert.ok(demo);
const make = (date: string, names: string[]): Snapshot => ({
  ...demo, date, status: "published", source: "community", publishedAt: `${date}T01:00:00Z`,
  items: names.map((name, index) => ({ ...demo.items[0], name, url: `https://github.com/${name}`, rank: index + 1 })),
});

test("topic rules classify by stated use rather than programming language alone", () => {
  assert.ok(topicsFor(demo.items.find((item) => item.name === "ollama/ollama")!).includes("ai"));
  assert.ok(topicsFor(demo.items.find((item) => item.name === "fastapi/fastapi")!).includes("backend"));
  const unknown: Repository = { ...demo.items[0], name: "a/b", summary: null, description: "", language: "Python" };
  assert.deepEqual(topicsFor(unknown), ["other"]);
});

test("new observations and consecutive days use only preceding records and stop at gaps", () => {
  const old = [make("2026-12-16", ["a/repeat"]), make("2026-12-17", ["a/repeat"])];
  const input = make("2026-12-18", ["a/repeat", "a/new"]);
  const decorated = decorateSnapshot(input, [...old, make("2026-12-19", ["a/new"])]);
  assert.equal(decorated.items[0].discovery?.consecutiveDays, 3);
  assert.equal(discoveryLabel(decorated.items[0]), "连续3天上榜");
  assert.equal(discoveryLabel(decorated.items[1]), "本站近2期新收录");
  assert.equal(decorateSnapshot(input, [old[0]]).items[0].discovery?.consecutiveDays, 1);
  assert.equal(input.items[0].discovery, undefined);
  assert.deepEqual(decorated.items.map((item) => item.rank), [1, 2]);
});

test("first dataset or preview cannot claim a repository is new to GitHub", () => {
  const input = make("2026-12-18", ["a/new"]);
  assert.equal(decorateSnapshot(input, []).items[0].discovery?.isNew, false);
  assert.equal(decorateSnapshot({ ...input, status: "preview" }, []).items[0].discovery, undefined);
  assert.equal(discoveryLabel(input.items[0]), null);
});

test("editorial selection is bounded, prioritizes useful new items and leaves original order intact", () => {
  const snapshot = decorateSnapshot(make("2026-12-18", ["a/old", "a/new", "a/third", "a/fourth"]), [make("2026-12-17", ["a/old"])]);
  snapshot.items[0].summaryLimited = true;
  const before = snapshot.items.map((item) => item.name);
  const selected = selectHighlights(snapshot.items);
  assert.equal(selected.length, 3);
  assert.equal(selected[0].name, "a/new");
  assert.equal(new Set(selected.map((item) => item.name)).size, 3);
  assert.deepEqual(snapshot.items.map((item) => item.name), before);
  assert.equal(selectHighlights([]).length, 0);
});

test("weekly reports deduplicate case-insensitively and use actual available calendar days", () => {
  const report = weeklyReport([
    make("2026-12-18", ["a/repeat", "a/new"]),
    make("2026-12-17", ["A/repeat"]),
    make("2026-12-10", ["a/too-old"]),
  ], "2026-12-18");
  assert.equal(report.from, "2026-12-12");
  assert.equal(report.availableDays, 2);
  assert.equal(report.items.length, 2);
  assert.equal(report.items[0].appearances, 2);
  assert.equal(report.items[0].lastDate, "2026-12-18");
  assert.equal(report.items[0].firstDate, "2026-12-17");
  assert.equal(shiftDate("2026-01-01", -1), "2025-12-31");
});

test("RSS supports validated interests, XML escaping and stable period-specific identifiers", () => {
  const snapshot = make("2026-12-18", ["a/project"]);
  snapshot.items[0].summary = "用于 AI 编码助手的工具，处理 <script> 与 A&B 文本。";
  assert.deepEqual(parseTopics("ai,ai,learning"), ["ai", "learning"]);
  assert.throws(() => parseTopics("not-a-topic"), /无效/);
  assert.throws(() => renderFeed([snapshot], "monthly", [], snapshot.date), /无效/);
  const daily = renderFeed([snapshot], "daily", ["ai"], snapshot.date);
  assert.match(daily, /<rss version="2.0">/);
  assert.match(daily, /daily:2026-12-18:ai/);
  assert.match(daily, /\?date=2026-12-18/);
  assert.ok(!daily.includes("<script>"));
  assert.match(daily, /&amp;lt;script&amp;gt;/);
  const weekly = renderFeed([snapshot], "weekly", [], snapshot.date);
  assert.match(weekly, /不是 GitHub 周榜/);
  assert.match(weekly, /tab=weekly/);
  assert.match(weekly, /weekly:2026-12-14:/);
  const nextDay = renderFeed([snapshot], "weekly", [], "2026-12-19");
  assert.match(nextDay, /weekly:2026-12-14:/);
  const unmatched = renderFeed([snapshot], "daily", ["other"], snapshot.date);
  assert.ok(!unmatched.includes("<item>"));
});
