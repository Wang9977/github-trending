import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, beforeEach, test } from "node:test";
import { getPlatformProxy } from "wrangler";
import { handleRequest } from "../worker/index";
import { syncSnapshot } from "../worker/service";
import type { Env } from "../worker/service";

let env: Env;
let dispose: () => Promise<void>;
const now = new Date("2026-12-14T01:00:00Z");
const chinese = "这是一个帮助开发者管理项目依赖的开源工具，将常见的依赖安装与环境配置操作整合起来，让团队能够使用统一的工作方式维护项目。";

before(async () => {
  const platform = await getPlatformProxy<Env>({ persist: false });
  env = { DB: platform.env.DB };
  dispose = platform.dispose;
  const migration = await readFile(new URL("../migrations/0001_init.sql", import.meta.url), "utf8");
  for (const statement of migration.split(";").filter((text) => text.trim())) {
    await env.DB.prepare(statement).run();
  }
});
after(async () => { if (dispose) await dispose(); });
beforeEach(async () => {
  await env.DB.batch(["snapshots", "summary_cache", "sync_runs"].map((table) =>
    env.DB.prepare(`DELETE FROM ${table}`)));
});

function source(date = now, description = chinese): typeof fetch {
  return async () => Response.json({
    pubDate: date.toUTCString(),
    items: [{ title: "owner/repo", url: "https://github.com/owner/repo", description, stars: "1,234" }],
  });
}

test("demo API, history and invalid inputs have explicit response shapes", async () => {
  const request = (path: string) => handleRequest(new Request(`https://demo.test${path}`), env);
  const response = await request("/api/trending?mode=demo");
  const body = await response.json<{ snapshot: { status: string; items: unknown[] } }>();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(body.snapshot.status, "sample");
  assert.equal(body.snapshot.items.length, 8);
  assert.equal((await request("/api/dates?mode=demo")).status, 200);
  assert.equal((await request("/api/trending?mode=unknown")).status, 400);
  assert.equal((await request("/api/trending?date=2026-02-30")).status, 400);
  assert.equal((await request("/api/trending?date=2000-01-01")).status, 404);
  assert.equal((await request("/api/no-such-route")).status, 404);
  assert.equal((await request("/api/trending?mode=live&date=2000-01-01")).status, 404);
});

test("manual sync is disabled by default and rejects unauthorized requests", async () => {
  const request = new Request("https://demo.test/api/admin/sync", { method: "POST" });
  assert.equal((await handleRequest(request, env)).status, 503);
  assert.equal((await handleRequest(request, { ...env, SYNC_TOKEN: "a-test-token-of-more-than-24-characters" })).status, 401);
});

test("successful sync atomically stores a complete Chinese snapshot and is idempotent", async () => {
  assert.equal((await syncSnapshot(env, now, source())).status, "published");
  assert.equal((await syncSnapshot(env, now, source())).status, "skipped");
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS count FROM snapshots").first<{ count: number }>())?.count, 1);
  const response = await handleRequest(new Request("https://demo.test/api/trending?mode=live"), env);
  const body = await response.json<{ snapshot: { status: string; items: { summary: string }[] } }>();
  assert.equal(body.snapshot.status, "published");
  assert.equal(body.snapshot.items[0].summary, chinese);
  const dates = await handleRequest(new Request("https://demo.test/api/dates?mode=live"), env);
  assert.deepEqual(await dates.json(), { dates: ["2026-12-14"] });
});

test("concurrent sync requests acquire only one lease", async () => {
  const results = await Promise.all([syncSnapshot(env, now, source()), syncSnapshot(env, now, source())]);
  assert.deepEqual(results.map((result) => result.status).sort(), ["published", "skipped"]);
});

test("default APIs return the published live snapshot and its history", async () => {
  await syncSnapshot(env, now, source());
  const response = await handleRequest(new Request("https://demo.test/api/trending"), env);
  const body = await response.json<{ snapshot: { status: string; source: string; items: { summary: string }[] } }>();
  assert.equal(response.status, 200);
  assert.equal(body.snapshot.status, "published");
  assert.equal(body.snapshot.source, "community");
  assert.equal(body.snapshot.items[0].summary, chinese);
  const dates = await handleRequest(new Request("https://demo.test/api/dates"), env);
  assert.deepEqual(await dates.json(), { dates: ["2026-12-14"] });
});

test("missing model configuration never publishes untranslated snapshots", async () => {
  await assert.rejects(() => syncSnapshot(env, now, source(now, "An English developer tool.")), /尚未配置/);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS count FROM snapshots").first<{ count: number }>())?.count, 0);
  const run = await env.DB.prepare("SELECT status, error FROM sync_runs").first<{ status: string; error: string }>();
  assert.equal(run?.status, "failed");
  assert.match(run?.error ?? "", /尚未配置/);
});

test("one failed summary prevents partial publication and failed tasks can retry", async () => {
  const configured: Env = { ...env, AI_API_KEY: "test-only", AI_MODEL: "test", AI_BASE_URL: "https://example.com/v1" };
  const failure: typeof fetch = async (input) => {
    if (String(input).endsWith("/chat/completions")) return new Response("unavailable", { status: 503 });
    return Response.json({
      pubDate: now.toUTCString(),
      items: [
        { title: "owner/chinese", url: "https://github.com/owner/chinese", description: chinese },
        { title: "owner/english", url: "https://github.com/owner/english", description: "An English developer tool." },
      ],
    });
  };
  await assert.rejects(() => syncSnapshot(configured, now, failure), /503/);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS count FROM snapshots").first<{ count: number }>())?.count, 0);
  assert.equal((await syncSnapshot(env, now, source())).status, "published");
  assert.equal((await env.DB.prepare("SELECT attempts FROM sync_runs").first<{ attempts: number }>())?.attempts, 2);
});

test("stale upstream data fails without overwriting the last successful snapshot", async () => {
  await syncSnapshot(env, now, source());
  const tomorrow = new Date("2026-12-15T01:00:00Z");
  await assert.rejects(() => syncSnapshot(env, tomorrow, source()), /尚未提供当天/);
  const rows = await env.DB.prepare("SELECT date FROM snapshots").all<{ date: string }>();
  assert.deepEqual(rows.results.map((row) => row.date), ["2026-12-14"]);
});

test("model summaries are cached by source content across daily snapshots", async () => {
  let modelCalls = 0;
  let sourceDate = now;
  const configured: Env = { ...env, AI_API_KEY: "test-only", AI_MODEL: "test", AI_BASE_URL: "https://example.com/v1" };
  const fetcher: typeof fetch = async (input) => {
    if (String(input).endsWith("/chat/completions")) {
      modelCalls++;
      return Response.json({ choices: [{ message: { content: JSON.stringify({ summary: chinese }) } }] });
    }
    return source(sourceDate, "An English package manager.")(input);
  };
  await syncSnapshot(configured, now, fetcher);
  sourceDate = new Date("2026-12-15T01:00:00Z");
  await syncSnapshot(configured, sourceDate, fetcher);
  assert.equal(modelCalls, 1);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS count FROM snapshots").first<{ count: number }>())?.count, 2);
});
