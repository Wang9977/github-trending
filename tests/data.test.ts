import assert from "node:assert/strict";
import test from "node:test";
import {
  beijingDate, filterRepositories, isStale, nextUpdate, normalizeFeed,
  needsReadme, parseCount, snapshotPath, validDate, validSummary,
} from "../shared/data";
import { DEMO_DATES, demoSnapshot } from "../shared/demo";
import { fetchFeed, fetchReadmeEvidence, generateSummary, summaryKey } from "../worker/service";

const now = new Date("2026-12-14T01:00:00Z");
const sourceItem = {
  title: "owner/project", url: "https://github.com/owner/project",
  description: "An open-source developer tool.", language: "TypeScript",
  stars: "12,345", forks: "100", addStars: "123",
};
const feed = (items: unknown[] = [sourceItem]) => ({ pubDate: now.toUTCString(), items });
const chinese = "这是一个帮助开发者管理项目依赖的开源工具，将常见的依赖安装与环境配置操作整合起来，让团队能够使用统一的工作方式维护项目。";

test("counts preserve missing values, normalize commas and reject malformed input", () => {
  assert.equal(parseCount("12,345"), 12345);
  assert.equal(parseCount(0), 0);
  assert.equal(parseCount(undefined), null);
  for (const value of ["1,2", "-2", "3k", {}, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => parseCount(value));
  }
});

test("feed preserves source order, source timestamp and missing fields", () => {
  const second = { ...sourceItem, title: "owner/another", url: "https://github.com/owner/another", stars: null, language: null };
  const snapshot = normalizeFeed(feed([sourceItem, second]), now);
  assert.equal(snapshot.items[0].name, "owner/project");
  assert.equal(snapshot.items[1].rank, 2);
  assert.equal(snapshot.items[0].stars, 12345);
  assert.equal(snapshot.items[1].stars, null);
  assert.equal(snapshot.items[0].summary, null);
  assert.equal(snapshot.items[0].summaryKind, "pending");
  assert.equal(snapshot.sourceUpdatedAt, now.toISOString());
  assert.equal(snapshot.status, "preview");
  assert.equal(snapshot.publishedAt, null);
});

test("feed rejects empty data, duplicate repositories, unsafe URLs and invalid timestamps", () => {
  for (const input of [
    feed([]), feed([sourceItem, sourceItem]),
    feed([{ ...sourceItem, url: "javascript:alert(1)" }]),
    feed([{ ...sourceItem, title: "bad/name/path" }]),
    feed([{ ...sourceItem, description: {} }]),
    { ...feed(), pubDate: "not-a-date" },
    { ...feed(), pubDate: "2026-12-15T00:00:00Z" },
  ]) assert.throws(() => normalizeFeed(input, now));
});

test("a valid original Chinese description does not need a model", () => {
  const snapshot = normalizeFeed(feed([{ ...sourceItem, description: chinese }]), now);
  assert.equal(snapshot.items[0].summary, chinese);
  assert.equal(snapshot.items[0].summaryKind, "original");
});

test("Chinese summary validation rejects English, short output and oversized output", () => {
  assert.equal(validSummary(chinese), true);
  assert.equal(validSummary("中文"), false);
  assert.equal(validSummary("A".repeat(80)), false);
  assert.equal(validSummary("中".repeat(181)), false);
  assert.equal(validSummary(null), false);
});

test("all editorial demo items have Chinese descriptions and are explicitly samples", () => {
  for (const date of DEMO_DATES) {
    const snapshot = demoSnapshot(date);
    assert.ok(snapshot);
    assert.equal(snapshot.source, "demo");
    assert.equal(snapshot.status, "sample");
    assert.equal(snapshot.publishedAt, null);
    assert.equal(snapshot.items.length, 8);
    for (const item of snapshot.items) assert.ok(validSummary(item.summary), item.name);
  }
  assert.equal(demoSnapshot("1999-01-01"), null);
});

test("search supports names, Chinese summaries, language filtering and source ranks", () => {
  const snapshot = demoSnapshot();
  assert.ok(snapshot);
  assert.equal(filterRepositories(snapshot.items, "VSCODE", "all").length, 1);
  assert.equal(filterRepositories(snapshot.items, "依赖", "Rust")[0].name, "astral-sh/uv");
  assert.equal(filterRepositories(snapshot.items, "", "Python").length, 2);
  assert.equal(filterRepositories(snapshot.items, "nothing-matches", "all").length, 0);
  assert.equal(filterRepositories(snapshot.items, "fastapi", "all")[0].rank, 8);
});

test("Beijing date boundaries and next 09:00 update are correct", () => {
  assert.equal(beijingDate(new Date("2026-12-13T16:01:00Z")), "2026-12-14");
  assert.equal(nextUpdate(new Date("2026-12-14T00:59:00Z")), "2026-12-14T01:00:00.000Z");
  assert.equal(nextUpdate(now), "2026-12-15T01:00:00.000Z");
  assert.equal(validDate("2026-02-29"), false);
  assert.equal(validDate("2028-02-29"), true);
  assert.equal(validDate("2026-2-9"), false);
  assert.equal(isStale("2026-12-13T12:00:00Z", now.getTime()), true);
});

test("upstream HTTP errors and malformed JSON are explicit failures", async () => {
  await assert.rejects(() => fetchFeed(async () => new Response("limited", { status: 429 }), now), /429/);
  await assert.rejects(() => fetchFeed(async () => new Response("<html>error</html>"), now), /JSON/);
});

test("summary cache key changes with source, model and prompt inputs", async () => {
  const key = await summaryKey("a/b", "one", "model", "https://example.com");
  assert.equal(key, await summaryKey("a/b", "one", "model", "https://example.com"));
  assert.notEqual(key, await summaryKey("a/b", "two", "model", "https://example.com"));
  assert.notEqual(key, await summaryKey("a/b", "one", "other", "https://example.com"));
});

test("model responses must have valid structured Chinese output", async () => {
  const env = {
    AI_API_KEY: "test-only", AI_MODEL: "test-model", AI_BASE_URL: "https://example.com/v1",
  };
  const fetcher: typeof fetch = async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ summary: chinese, limited: false }) } }],
  });
  assert.deepEqual(await generateSummary("owner/repo", "A package manager.", env, fetcher), { text: chinese, limited: false });
  await assert.rejects(() => generateSummary("owner/repo", "", env, fetcher), /缺少原始简介/);
  await assert.rejects(() => generateSummary("owner/repo", "description", env, async () => Response.json({
    choices: [{ message: { content: '{"summary":"English only"}' } }],
  })), /校验/);
  await assert.rejects(() => generateSummary("owner/repo", "description", env, async () => Response.json({})), /结构异常/);
});

test("README evidence uses GitHub raw content without model credentials and removes noisy markup", async () => {
  const evidence = await fetchReadmeEvidence("owner/repo", async (input, init) => {
    assert.equal(String(input), "https://api.github.com/repos/owner/repo/readme");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("Accept"), "application/vnd.github.raw+json");
    assert.equal(headers.get("Authorization"), null);
    return new Response("---\ntitle: metadata-only\n---\n# Project\n<!-- hidden-only -->\n![badge](https://example.com/image)\n<p>A course about production RAG systems.</p>\n```sh\nirrelevant-code\n```\n[Documentation](https://example.com)");
  });
  assert.match(evidence, /production RAG systems/);
  assert.match(evidence, /Documentation/);
  assert.doesNotMatch(evidence, /metadata-only|hidden-only|irrelevant-code|<p>|!\[badge\]/);
});

test("README evidence is bounded and cancels large streams instead of downloading them all", async () => {
  let pulls = 0;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls++;
      controller.enqueue(new TextEncoder().encode("a".repeat(1024)));
    },
    cancel() { cancelled = true; },
  });
  const evidence = await fetchReadmeEvidence("owner/repo", async () => new Response(stream));
  assert.ok(evidence.length <= 4000);
  assert.ok(cancelled);
  assert.ok(pulls <= 34);
});

test("README failures, empty content and unsafe repository names are not silently accepted", async () => {
  for (const status of [403, 404]) {
    await assert.rejects(() => fetchReadmeEvidence("owner/repo", async () => new Response("", { status })), new RegExp(`HTTP ${status}`));
  }
  await assert.rejects(() => fetchReadmeEvidence("owner/repo", async () => new Response("![badge](https://example.com/image)")), /没有可用于/);
  let calls = 0;
  await assert.rejects(() => fetchReadmeEvidence("owner/..", async () => { calls++; return new Response(""); }), /仓库名称无效/);
  assert.equal(calls, 0);
});

test("model explicitly marks limited evidence and can return concise factual summaries", async () => {
  const config = { AI_API_KEY: "test-only", AI_MODEL: "test", AI_BASE_URL: "https://example.com/v1" };
  const brief = "这是一个提供项目插件资料的公开代码仓库。";
  const result = await generateSummary("owner/repo", "Plugin resources.", config, async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    assert.match(body.messages[0].content, /不为字数凑话/);
    assert.equal(body.max_tokens, 512);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ summary: brief, limited: true }) } }] });
  });
  assert.deepEqual(result, { text: brief, limited: true });
  await assert.rejects(() => generateSummary("owner/repo", "description", config, async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify({ summary: brief }) } }] })), /校验/);
  await assert.rejects(() => generateSummary("owner/repo", "description", config, async () => {
    throw new Error("private provider error");
  }), /中文简介请求超时或网络失败/);
});
