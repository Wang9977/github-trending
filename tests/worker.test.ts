import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { after, before, beforeEach, test } from "node:test";
import { getPlatformProxy } from "wrangler";
import { handleRequest, runScheduled } from "../worker/index";
import { syncSnapshot } from "../worker/service";
import type { Env } from "../worker/service";
import { digestMessage, sendDailyNotification } from "../worker/notifications";
import type { Snapshot } from "../shared/types";

let env: Env;
let dispose: () => Promise<void>;
const now = new Date("2026-12-14T01:00:00Z");
const chinese = "这是一个帮助开发者管理项目依赖的开源工具，将常见的依赖安装与环境配置操作整合起来，让团队能够使用统一的工作方式维护项目。";

before(async () => {
  const platform = await getPlatformProxy<Env>({ persist: false });
  env = { DB: platform.env.DB };
  dispose = platform.dispose;
  const directory = new URL("../migrations/", import.meta.url);
  for (const file of (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort()) {
    const migration = await readFile(new URL(file, directory), "utf8");
    for (const statement of migration.split(";").filter((text) => text.trim())) {
      await env.DB.prepare(statement).run();
    }
  }
});
after(async () => { if (dispose) await dispose(); });
beforeEach(async () => {
  await env.DB.batch(["notification_runs", "snapshots", "summary_cache", "sync_runs"].map((table) =>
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

test("missing descriptions use README evidence, preserve original data and refresh cache when README changes", async () => {
  let date = now;
  let readme = "# Project\nA course about production RAG systems.";
  let modelCalls = 0;
  const configured: Env = { ...env, AI_API_KEY: "test-only", AI_MODEL: "test", AI_BASE_URL: "https://example.com/v1" };
  const fetcher: typeof fetch = async (input, init) => {
    if (String(input).endsWith("/readme")) return new Response(readme);
    if (String(input).endsWith("/chat/completions")) {
      modelCalls++;
      const body = JSON.parse(String(init?.body));
      const supplied = JSON.parse(body.messages[1].content);
      assert.match(supplied.description, /公开 README 摘录/);
      assert.match(supplied.description, /production RAG/);
      return Response.json({ choices: [{ message: { content: JSON.stringify({ summary: chinese }) } }] });
    }
    return source(date, "")(input);
  };
  await syncSnapshot(configured, date, fetcher);
  const row = await env.DB.prepare("SELECT payload FROM snapshots").first<{ payload: string }>();
  assert.ok(row);
  const snapshot: Snapshot = JSON.parse(row.payload);
  assert.equal(snapshot.items[0].description, "");
  assert.equal(snapshot.items[0].summarySource, "readme");
  assert.equal(snapshot.items[0].summary, chinese);
  date = new Date("2026-12-15T01:00:00Z");
  await syncSnapshot(configured, date, fetcher);
  assert.equal(modelCalls, 1);
  readme += "\nAdditional production RAG evaluation lessons.";
  date = new Date("2026-12-16T01:00:00Z");
  await syncSnapshot(configured, date, fetcher);
  assert.equal(modelCalls, 2);
});

test("unavailable README keeps the previous complete snapshot and never fabricates a summary", async () => {
  const yesterday = new Date(now.getTime() - 86_400_000);
  await syncSnapshot(env, yesterday, source(yesterday));
  let modelCalls = 0;
  const fetcher: typeof fetch = async (input) => {
    if (String(input).endsWith("/readme")) return new Response("", { status: 404 });
    if (String(input).endsWith("/chat/completions")) {
      modelCalls++;
      return Response.json({});
    }
    return source(now, "")(input);
  };
  await assert.rejects(() => syncSnapshot(env, now, fetcher), /读取公开 README 失败/);
  const rows = await env.DB.prepare("SELECT date FROM snapshots").all<{ date: string }>();
  assert.deepEqual(rows.results.map((row) => row.date), ["2026-12-13"]);
  assert.equal(modelCalls, 0);
});

const pushKey = "SCT-test-only-not-a-real-key";
const acceptPush: typeof fetch = async () => Response.json({ code: 0 });

test("notification is disabled without a key and rejects other key formats", async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; return Response.json({ code: 0 }); };
  assert.equal((await sendDailyNotification(env, now, fetcher)).status, "disabled");
  await assert.rejects(() => sendDailyNotification({ ...env, SERVERCHAN_SENDKEY: "sctp-test-key" }, now, fetcher), /Turbo/);
  assert.equal(calls, 0);
});

test("digest includes only Top 5, a full-list link and the source time", async () => {
  await syncSnapshot(env, now, async () => Response.json({
    pubDate: now.toUTCString(),
    items: Array.from({ length: 6 }, (_, index) => ({
      title: `owner/repo-${index}`, url: `https://github.com/owner/repo-${index}`, description: chinese,
    })),
  }));
  const row = await env.DB.prepare("SELECT payload FROM snapshots").first<{ payload: string }>();
  assert.ok(row);
  const snapshot: Snapshot = JSON.parse(row.payload);
  const message = digestMessage(snapshot);
  assert.ok([...message.title].length <= 32);
  assert.match(message.title, /6个项目/);
  assert.match(message.desp, /repo-4/);
  assert.doesNotMatch(message.desp, /repo-5/);
  assert.match(message.desp, /查看完整榜单/);
  assert.match(message.desp, /源数据时间/);
  assert.throws(() => digestMessage({ ...snapshot, source: "demo" }), /完整性/);
});

test("a successful digest is sent once without leaking unrelated credentials", async () => {
  await syncSnapshot(env, now, source());
  const configured: Env = { ...env, SERVERCHAN_SENDKEY: pushKey, AI_API_KEY: "test-model-credential" };
  let calls = 0;
  const fetcher: typeof fetch = async (input, init) => {
    calls++;
    assert.equal(String(input), `https://sctapi.ftqq.com/${pushKey}.send`);
    assert.equal(init?.method, "POST");
    const body = String(init?.body);
    assert.match(new URLSearchParams(body).get("desp") ?? "", /管理项目依赖/);
    assert.ok(!body.includes(configured.AI_API_KEY ?? ""));
    return Response.json({ code: 0 });
  };
  assert.equal((await sendDailyNotification(configured, now, fetcher)).status, "sent");
  assert.equal((await sendDailyNotification(configured, now, fetcher)).status, "skipped");
  assert.equal(calls, 1);
  const row = await env.DB.prepare("SELECT status, attempts FROM notification_runs").first<{ status: string; attempts: number }>();
  assert.deepEqual(row, { status: "sent", attempts: 1 });
});

test("concurrent notification requests cannot both send the same digest", async () => {
  await syncSnapshot(env, now, source());
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; return Response.json({ code: 0 }); };
  const configured = { ...env, SERVERCHAN_SENDKEY: pushKey };
  const results = await Promise.all([
    sendDailyNotification(configured, now, fetcher), sendDailyNotification(configured, now, fetcher),
  ]);
  assert.equal(calls, 1);
  assert.equal(results.filter((result) => result.status === "sent").length, 1);
});

test("missing today's snapshot sends one delay notice, then one real digest after publication", async () => {
  const yesterday = new Date(now.getTime() - 86_400_000);
  await syncSnapshot(env, yesterday, source(yesterday));
  const configured = { ...env, SERVERCHAN_SENDKEY: pushKey };
  const titles: string[] = [];
  const fetcher: typeof fetch = async (_input, init) => {
    titles.push(new URLSearchParams(String(init?.body)).get("title") ?? "");
    return Response.json({ code: 0 });
  };
  assert.equal((await sendDailyNotification(configured, now, fetcher)).kind, "delay");
  assert.equal((await sendDailyNotification(configured, now, fetcher)).status, "skipped");
  await syncSnapshot(env, now, source());
  assert.equal((await sendDailyNotification(configured, now, fetcher)).kind, "digest");
  assert.equal((await sendDailyNotification(configured, now, fetcher)).status, "skipped");
  assert.equal(titles.length, 2);
  assert.match(titles[0], /更新稍有延迟/);
  assert.match(titles[1], /2026-12-14/);
  assert.doesNotMatch(titles[1], /延迟/);
});

test("provider rejection is explicit and retries are capped at three attempts", async () => {
  await syncSnapshot(env, now, source());
  let calls = 0;
  const configured = { ...env, SERVERCHAN_SENDKEY: pushKey };
  const fetcher: typeof fetch = async () => { calls++; return Response.json({ code: 40001, message: pushKey }); };
  for (let attempt = 0; attempt < 3; attempt++) {
    await assert.rejects(() => sendDailyNotification(configured, now, fetcher), /code 40001/);
  }
  await assert.rejects(() => sendDailyNotification(configured, now, fetcher), /重试上限/);
  assert.equal(calls, 3);
  const row = await env.DB.prepare("SELECT status, attempts, error FROM notification_runs")
    .first<{ status: string; attempts: number; error: string }>();
  assert.equal(row?.status, "failed");
  assert.equal(row?.attempts, 3);
  assert.ok(!row?.error.includes(pushKey));
});

test("failed delivery can succeed on a later compensation run", async () => {
  await syncSnapshot(env, now, source());
  const configured = { ...env, SERVERCHAN_SENDKEY: pushKey };
  await assert.rejects(() => sendDailyNotification(configured, now, async () => new Response("", { status: 429 })), /429/);
  assert.equal((await sendDailyNotification(configured, now, acceptPush)).status, "sent");
  assert.equal((await env.DB.prepare("SELECT attempts FROM notification_runs").first<{ attempts: number }>())?.attempts, 2);
});

const ambiguousResponses: [string, typeof fetch][] = [
  ["network failure", async () => { throw new Error(`Network error at ${pushKey}`); }],
  ["HTTP 500", async () => new Response("", { status: 500 })],
  ["malformed JSON", async () => new Response("<html>error</html>")],
  ["missing result code", async () => Response.json({})],
];
for (const [label, fetcher] of ambiguousResponses) {
  test(`ambiguous ${label} stops automatic resend and never records the SendKey`, async () => {
    await syncSnapshot(env, now, source());
    const configured = { ...env, SERVERCHAN_SENDKEY: pushKey };
    await assert.rejects(() => sendDailyNotification(configured, now, fetcher));
    await assert.rejects(() => sendDailyNotification(configured, now, acceptPush), /未知/);
    const row = await env.DB.prepare("SELECT status, attempts, error FROM notification_runs")
      .first<{ status: string; attempts: number; error: string }>();
    assert.equal(row?.status, "unknown");
    assert.equal(row?.attempts, 1);
    assert.ok(!row?.error.includes(pushKey));
  });
}

test("expired send leases become unknown instead of risking duplicate messages", async () => {
  await syncSnapshot(env, now, source());
  await env.DB.prepare(`
    INSERT INTO notification_runs (day, kind, status, started_at, updated_at, lease_until)
    VALUES ('2026-12-14', 'digest', 'sending', ?, ?, ?)
  `).bind(now.toISOString(), now.toISOString(), now.getTime() - 1).run();
  await assert.rejects(() => sendDailyNotification({ ...env, SERVERCHAN_SENDKEY: pushKey }, now, acceptPush), /未知/);
  assert.equal((await env.DB.prepare("SELECT status FROM notification_runs").first<{ status: string }>())?.status, "unknown");
});

test("08:45 prepares, 09:00 sends and later compensation does not duplicate", async () => {
  const prepareNow = new Date("2026-12-14T00:45:00Z");
  const configured = { ...env, SERVERCHAN_SENDKEY: pushKey };
  let pushes = 0;
  let sources = 0;
  const fetcher: typeof fetch = async (input) => {
    if (String(input).startsWith("https://sctapi.ftqq.com/")) {
      pushes++;
      return Response.json({ code: 0 });
    }
    sources++;
    return source(prepareNow)(input);
  };
  await runScheduled("45 0 * * *", configured, prepareNow, fetcher);
  assert.equal(pushes, 0);
  await runScheduled("0 1 * * *", configured, now, fetcher);
  await runScheduled("5 1 * * *", configured, now, fetcher);
  await runScheduled("10 1 * * *", configured, now, fetcher);
  assert.equal(pushes, 1);
  assert.equal(sources, 1);
});

test("failed regeneration still sends a delay notice and remains an explicit scheduled failure", async () => {
  const configured = { ...env, SERVERCHAN_SENDKEY: pushKey };
  let pushes = 0;
  const fetcher: typeof fetch = async (input) => {
    if (String(input).startsWith("https://sctapi.ftqq.com/")) {
      pushes++;
      return Response.json({ code: 0 });
    }
    return new Response("", { status: 503 });
  };
  await assert.rejects(() => runScheduled("5 1 * * *", configured, now, fetcher), /503/);
  await assert.rejects(() => runScheduled("10 1 * * *", configured, now, fetcher), /503/);
  assert.equal(pushes, 1);
});

test("notification admin endpoint requires authorization and schedules match deployment config", async () => {
  const request = new Request("https://demo.test/api/admin/notify", { method: "POST" });
  assert.equal((await handleRequest(request, { ...env, SYNC_TOKEN: "a-test-token-of-more-than-24-characters" })).status, 401);
  await assert.rejects(() => runScheduled("invalid-cron", env, now, acceptPush), /未识别/);
  const config = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  assert.deepEqual(config.triggers.crons, ["45 0 * * *", "0 1 * * *", "5 1 * * *", "10 1 * * *"]);
  assert.ok(config.compatibility_flags.includes("fetch_redirect_error"));
});
