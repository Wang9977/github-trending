import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { after, before, beforeEach, test } from "node:test";
import { getPlatformProxy } from "wrangler";
import { handleRequest, runScheduled } from "../worker/index";
import { reserveModelRequest, syncSnapshot } from "../worker/service";
import type { Env } from "../worker/service";
import { createDigestEdition, digestMessage, sendAdminAlert, sendDailyNotification } from "../worker/notifications";
import type { Snapshot, TrendingResponse } from "../shared/types";
import { AppError, beijingDate } from "../shared/data";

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
  await env.DB.batch(["digest_editions", "notification_runs", "snapshots", "summary_cache", "sync_runs", "model_usage"].map((table) =>
    env.DB.prepare(`DELETE FROM ${table}`)));
});

function source(date = now, description = chinese): typeof fetch {
  return async () => Response.json({
    pubDate: date.toUTCString(),
    items: [{ title: "owner/repo", url: "https://github.com/owner/repo", description, stars: "1,234" }],
  });
}

test("parallel model requests cannot exceed the persisted budget; next day gets a fresh budget", async () => {
  const configured = { ...env, DAILY_MODEL_REQUEST_LIMIT: "2" };
  const results = await Promise.allSettled(Array.from({ length: 5 }, () => reserveModelRequest(configured, "2026-12-14")));
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 2);
  await assert.rejects(() => reserveModelRequest(configured, "2026-12-14"), /模型调用上限/);
  await reserveModelRequest(configured, "2026-12-15");
  await assert.rejects(() => reserveModelRequest({ ...env, DAILY_MODEL_REQUEST_LIMIT: "101" }, "2026-12-15"), /1–100/);
});

test("failed upstream model calls consume budget; exhaustion preserves the previous snapshot", async () => {
  await syncSnapshot(env, now, source());
  const tomorrow = new Date(now.getTime() + 86_400_000);
  const configured = { ...env, DAILY_MODEL_REQUEST_LIMIT: "1", AI_API_KEY: "test", AI_MODEL: "test", AI_BASE_URL: "https://example.com/v1" };
  let calls = 0;
  const upstream: typeof fetch = async (input) => {
    if (String(input).endsWith("/chat/completions")) {
      calls++;
      return new Response("", { status: 503 });
    }
    if (String(input).endsWith("/readme")) return new Response("A tool for rendering documentation.");
    return source(tomorrow, "Documentation renderer")(input);
  };
  await assert.rejects(() => syncSnapshot(configured, tomorrow, upstream), /HTTP 503/);
  await assert.rejects(() => syncSnapshot(configured, tomorrow, upstream), /模型调用上限/);
  assert.equal(calls, 1);
  assert.deepEqual((await env.DB.prepare("SELECT date FROM snapshots").all()).results, [{ date: "2026-12-14" }]);
});

test("repeated failed sync attempts stop at five without another upstream request", async () => {
  let calls = 0;
  const upstream: typeof fetch = async () => { calls++; return new Response("", { status: 503 }); };
  for (let attempt = 0; attempt < 5; attempt++) await assert.rejects(() => syncSnapshot(env, now, upstream), /HTTP 503/);
  await assert.rejects(() => syncSnapshot(env, now, upstream), /生成尝试上限/);
  assert.equal(calls, 5);
});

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

test("a superseded sync cannot overwrite the winning snapshot or its status", async () => {
  for (const fails of [false, true]) {
    const time = new Date(now.getTime() + Number(fails) * 86_400_000);
    let unblock!: () => void;
    let signal!: () => void;
    const stalled = new Promise<void>((resolve) => { unblock = resolve; });
    const started = new Promise<void>((resolve) => { signal = resolve; });
    const first = syncSnapshot(env, time, async () => {
      signal();
      await stalled;
      return fails ? new Response("", { status: 503 }) : source(time)("https://example.test/trending");
    });
    const priorResult = fails ? assert.rejects(first, /HTTP 503/) : first.then((result) => assert.equal(result.status, "skipped"));
    await started;
    const newerFeed = async () => {
      const { pubDate, items } = await (await source(time)("https://example.test/trending")).json<{ pubDate: string; items: Record<string, unknown>[] }>();
      return Response.json({ pubDate, items: [{ ...items[0], title: "owner/winner", url: "https://github.com/owner/winner" }] });
    };
    try {
      assert.equal((await syncSnapshot(env, new Date(time.getTime() + 900_000), newerFeed)).status, "published");
    } finally {
      unblock();
      await priorResult;
    }
    const day = beijingDate(time);
    const state = await env.DB.prepare("SELECT status, attempts FROM sync_runs WHERE day = ?").bind(day).first();
    assert.deepEqual(state, { status: "success", attempts: 2 });
    const saved = await env.DB.prepare("SELECT payload FROM snapshots WHERE date = ?").bind(day).first<{ payload: string }>();
    assert.ok(saved && JSON.parse(saved.payload).items[0].name === "owner/winner");
  }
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
      return Response.json({ choices: [{ message: { content: JSON.stringify({ summary: chinese, limited: false }) } }] });
    }
    if (String(input).endsWith("/readme")) return new Response("# Project\nA Python dependency manager with reproducible virtual environments.");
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
      return Response.json({ choices: [{ message: { content: JSON.stringify({ summary: chinese, limited: false }) } }] });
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

test("digest includes the full ranking with ordered GitHub links, summaries, and an upfront search link", async () => {
  await syncSnapshot(env, now, async () => Response.json({
    pubDate: now.toUTCString(),
    items: Array.from({ length: 13 }, (_, index) => ({
      title: `owner/repo-${index}`, url: `https://github.com/owner/repo-${index}`, description: chinese,
      ...(index === 0 ? { language: "Python", addStars: "1,850" } : {}),
    })),
  }));
  const row = await env.DB.prepare("SELECT payload FROM snapshots").first<{ payload: string }>();
  assert.ok(row);
  const snapshot: Snapshot = JSON.parse(row.payload);
  const message = digestMessage(snapshot);
  assert.ok([...message.title].length <= 32);
  assert.match(message.title, /全榜 13个项目/);
  const sections = message.desp.split("\n\n");
  assert.match(sections[0], /\?date=2026-12-14&tab=all\)/);
  assert.equal(sections[1], "## 今日变化");
  assert.match(message.desp, /今日全榜 13 个项目/);
  assert.match(message.desp, /本期新增 Star 最多：\[owner\/repo-0\].*★ 1,850/);
  assert.doesNotMatch(message.desp, /相比昨日|Agent 工程速读/);
  const entries = sections.slice(sections.indexOf("## 完整榜单") + 1);
  assert.deepEqual(entries.filter((section) => section.startsWith("### ")), snapshot.items.map(({ rank, name, url }) =>
    `### 原榜 #${rank} · [${name}](${url})`));
  assert.equal(entries.filter((section) => section === chinese).length, 13);
  assert.deepEqual(entries.filter((section) => section.includes("本期新增")), ["Python · 本期新增 ★ 1,850"]);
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
  const delayed = await sendDailyNotification(configured, now, fetcher);
  assert.ok("kind" in delayed);
  assert.equal(delayed.kind, "delay");
  assert.equal((await sendDailyNotification(configured, now, fetcher)).status, "skipped");
  await syncSnapshot(env, now, source());
  const digest = await sendDailyNotification(configured, now, fetcher);
  assert.ok("kind" in digest);
  assert.equal(digest.kind, "digest");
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

test("archive write failure rolls back the claim and allows compensation without a duplicate send", async () => {
  await syncSnapshot(env, now, source());
  const configured = { ...env, SERVERCHAN_SENDKEY: pushKey };
  await env.DB.prepare(
    "CREATE TRIGGER reject_test_archive BEFORE INSERT ON digest_editions BEGIN SELECT RAISE(ABORT, 'fixture archive failure'); END",
  ).run();
  let outbound = 0;
  const simulated = async () => { outbound++; return Response.json({ code: 0 }); };
  try {
    await assert.rejects(() => sendDailyNotification(configured, now, simulated), /fixture archive failure/);
    assert.equal(outbound, 0);
    assert.equal(await env.DB.prepare("SELECT status FROM notification_runs WHERE kind = 'digest'").first(), null);
  } finally {
    await env.DB.prepare("DROP TRIGGER reject_test_archive").run();
  }
  const later = new Date(now.getTime() + 300_000);
  assert.equal((await sendDailyNotification(configured, later, simulated)).status, "sent");
  assert.equal((await sendDailyNotification(configured, later, simulated)).status, "skipped");
  assert.equal(outbound, 1);
});

test("a Cloudflare event delayed across Beijing midnight does not access the new day", async () => {
  const configured = { ...env, SERVERCHAN_SENDKEY: pushKey };
  const scheduled = new Date("2026-12-14T01:00:00Z");
  const actual = new Date("2026-12-14T16:01:00Z");
  const noFetch = async () => { throw new Error("No outbound requests for an expired event"); };
  for (const cron of ["45 0 * * *", "0 1 * * *", "5 1 * * *", "10 1 * * *"]) {
    assert.deepEqual(await runScheduled(cron, configured, actual, noFetch, scheduled.getTime()), {
      status: "skipped", date: "2026-12-14",
    });
  }
  assert.equal(await env.DB.prepare("SELECT day FROM sync_runs").first(), null);
  assert.equal(await env.DB.prepare("SELECT day FROM notification_runs").first(), null);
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
  assert.equal(pushes, 2);
});

test("notification admin endpoint requires authorization and schedules match deployment config", async () => {
  const request = new Request("https://demo.test/api/admin/notify", { method: "POST" });
  assert.equal((await handleRequest(request, { ...env, SYNC_TOKEN: "a-test-token-of-more-than-24-characters" })).status, 401);
  await assert.rejects(() => runScheduled("invalid-cron", env, now, acceptPush), /未识别/);
  const config = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  assert.deepEqual(config.triggers.crons, ["45 0 * * *", "0 1 * * *", "5 1 * * *", "10 1 * * *"]);
  assert.ok(config.compatibility_flags.includes("fetch_redirect_error"));
});

test("short nonempty slogans use README and retain original descriptions", async () => {
  const configured: Env = { ...env, AI_API_KEY: "test-only", AI_MODEL: "test", AI_BASE_URL: "https://example.com/v1" };
  let readmes = 0;
  const fetcher: typeof fetch = async (input, init) => {
    if (String(input).endsWith("/readme")) { readmes++; return new Response("# Example\nA local tool that manages Python virtual environments."); }
    if (String(input).endsWith("/chat/completions")) {
      const request = JSON.parse(String(init?.body));
      const evidence = JSON.parse(request.messages[1].content).description;
      assert.match(evidence, /OpenAI Plugins/);
      assert.match(evidence, /virtual environments/);
      return Response.json({ choices: [{ message: { content: JSON.stringify({ summary: chinese, limited: false }) } }] });
    }
    return source(now, "OpenAI Plugins")(input);
  };
  await syncSnapshot(configured, now, fetcher);
  const row = await env.DB.prepare("SELECT payload FROM snapshots").first<{ payload: string }>();
  const saved: Snapshot = JSON.parse(row?.payload ?? "{}");
  assert.equal(readmes, 1);
  assert.equal(saved.items[0].description, "OpenAI Plugins");
  assert.equal(saved.items[0].summarySource, "readme");
  assert.equal(saved.items[0].summaryLimited, false);
});

test("unavailable optional README uses original evidence with explicit limited label", async () => {
  const configured: Env = { ...env, AI_API_KEY: "test-only", AI_MODEL: "test", AI_BASE_URL: "https://example.com/v1" };
  await syncSnapshot(configured, now, async (input) => {
    if (String(input).endsWith("/readme")) return new Response("", { status: 404 });
    if (String(input).endsWith("/chat/completions")) return Response.json({
      choices: [{ message: { content: JSON.stringify({ summary: "这是一个提供项目插件资料的公开代码仓库。", limited: false }) } }],
    });
    return source(now, "Plugin resources.")(input);
  });
  const row = await env.DB.prepare("SELECT payload FROM snapshots").first<{ payload: string }>();
  const saved: Snapshot = JSON.parse(row?.payload ?? "{}");
  assert.equal(saved.items[0].summarySource, "description");
  assert.equal(saved.items[0].summaryLimited, true);
});

test("editorial refresh preserves today's ranks and source timestamp without sending notifications", async () => {
  await syncSnapshot(env, now, source());
  const before = await env.DB.prepare("SELECT payload FROM snapshots").first<{ payload: string }>();
  let calls = 0;
  await syncSnapshot(env, now, async () => { calls++; throw new Error("Should not fetch unchanged Chinese evidence"); }, true);
  const after = await env.DB.prepare("SELECT payload FROM snapshots").first<{ payload: string }>();
  const a: Snapshot = JSON.parse(before?.payload ?? "{}");
  const b: Snapshot = JSON.parse(after?.payload ?? "{}");
  assert.equal(calls, 0);
  assert.deepEqual(b.items, a.items);
  assert.equal(b.sourceUpdatedAt, a.sourceUpdatedAt);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS count FROM notification_runs").first<{ count: number }>())?.count, 0);
});

test("failed refresh retains the last complete snapshot", async () => {
  const configured: Env = { ...env, AI_API_KEY: "test-only", AI_MODEL: "test", AI_BASE_URL: "https://example.com/v1" };
  await syncSnapshot(env, now, source());
  const saved = await env.DB.prepare("SELECT payload FROM snapshots").first<{ payload: string }>();
  assert.ok(saved);
  const snapshot: Snapshot = JSON.parse(saved.payload);
  snapshot.items[0].summaryKind = "generated";
  await env.DB.prepare("UPDATE snapshots SET payload = ?").bind(JSON.stringify(snapshot)).run();
  await assert.rejects(() => syncSnapshot(configured, now, async () => new Response("", { status: 503 }), true));
  const after = await env.DB.prepare("SELECT payload FROM snapshots").first<{ payload: string }>();
  assert.equal(after?.payload, JSON.stringify(snapshot));
});

test("public historical response hides operational errors and scopes lastRun to the selected date", async () => {
  await syncSnapshot(env, now, source());
  const today = beijingDate();
  await env.DB.prepare("INSERT INTO sync_runs (day, status, started_at, lease_until, error) VALUES (?, 'failed', ?, 0, 'private internal model error')")
    .bind(today, new Date().toISOString()).run();
  const response = await handleRequest(new Request("https://demo.test/api/trending?date=2026-12-14"), env);
  const text = await response.text();
  const body: TrendingResponse = JSON.parse(text);
  assert.equal(body.lastRun?.status, "success");
  assert.equal(body.lastRun?.error, null);
  assert.equal(body.update.date, today);
  assert.equal(body.update.state, "delayed");
  assert.ok(!text.includes("private internal"));
});

test("today's public update state distinguishes published readiness and provider acceptance", async () => {
  const current = new Date();
  await syncSnapshot(env, current, source(current));
  const day = beijingDate(current);
  await env.DB.prepare("INSERT INTO notification_runs (day, kind, status, started_at, updated_at, lease_until) VALUES (?, 'digest', 'sent', ?, ?, 0)")
    .bind(day, current.toISOString(), current.toISOString()).run();
  const response = await handleRequest(new Request("https://demo.test/api/trending"), env);
  const body: TrendingResponse = await response.json();
  assert.equal(body.update.state, "ready");
  assert.equal(body.update.notification, "accepted");
});

test("admin status is protected and exposes operational detail only to authenticated operators", async () => {
  const configured = { ...env, SYNC_TOKEN: "a-test-token-of-more-than-24-characters" };
  assert.equal((await handleRequest(new Request("https://demo.test/api/admin/status"), configured)).status, 401);
  const response = await handleRequest(new Request("https://demo.test/api/admin/status", {
    headers: { Authorization: `Bearer ${configured.SYNC_TOKEN}` },
  }), configured);
  assert.equal(response.status, 200);
  const body = await response.json<{ sync: unknown[]; notifications: unknown[] }>();
  assert.ok(Array.isArray(body.sync));
  assert.ok(Array.isArray(body.notifications));
});

test("admin alerts are distinct, redact secrets, respect dedicated channel and deduplicate daily", async () => {
  const configured: Env = {
    ...env, SERVERCHAN_SENDKEY: pushKey, ADMIN_SERVERCHAN_SENDKEY: "SCT-dedicated-admin-test",
    AI_API_KEY: "sensitive-model-test", SYNC_TOKEN: "sensitive-sync-test",
  };
  let requests = 0;
  const fetcher: typeof fetch = async (input, init) => {
    requests++;
    assert.equal(String(input), `https://sctapi.ftqq.com/${configured.ADMIN_SERVERCHAN_SENDKEY}.send`);
    const params = new URLSearchParams(String(init?.body));
    assert.match(params.get("title") ?? "", /管理告警/);
    const text = params.get("desp") ?? "";
    assert.match(text, /README/);
    assert.doesNotMatch(text, /sensitive-model-test|sensitive-sync-test|SCT-test-only/);
    return Response.json({ code: 0 });
  };
  const failure = new AppError("README failed sensitive-model-test sensitive-sync-test SCT-test-only-not-a-real-key");
  await sendAdminAlert(configured, "45 0 * * *", failure, now, fetcher);
  await sendAdminAlert(configured, "5 1 * * *", failure, now, fetcher);
  assert.equal(requests, 1);
  const records = await env.DB.prepare("SELECT kind, status FROM notification_runs").all();
  assert.deepEqual(records.results, [{ kind: "admin", status: "sent" }]);
});

test("failed alert delivery never turns a failed cron into a success", async () => {
  const configured = { ...env, SERVERCHAN_SENDKEY: pushKey };
  await assert.rejects(() => runScheduled("45 0 * * *", configured, now, async () => new Response("", { status: 503 })), /HTTP 503/);
  const row = await env.DB.prepare("SELECT status FROM notification_runs WHERE kind = 'admin'").first<{ status: string }>();
  assert.equal(row?.status, "unknown");
});

test("weekly and RSS endpoints require published data and reject invalid subscriptions", async () => {
  const request = (path: string) => handleRequest(new Request(`https://demo.test${path}`), env);
  assert.equal((await request("/api/weekly")).status, 404);
  await syncSnapshot(env, now, source());
  const next = new Date(now.getTime() + 86_400_000);
  await syncSnapshot(env, next, source(next));
  const weekly = await request("/api/weekly");
  const body = await weekly.json<{ availableDays: number; items: { appearances: number }[] }>();
  assert.equal(body.availableDays, 2);
  assert.equal(body.items[0].appearances, 2);
  const feed = await request("/api/feed?period=daily");
  assert.equal(feed.status, 200);
  assert.match(feed.headers.get("Content-Type") ?? "", /rss\+xml/);
  assert.match(await feed.text(), /2026-12-15/);
  assert.equal((await request("/api/feed?topics=invalid")).status, 400);
  assert.equal((await request("/api/feed?period=monthly")).status, 400);
  assert.equal((await request("/api/weekly?mode=demo")).status, 400);
  const historical = await request("/api/trending?date=2026-12-14");
  const history: TrendingResponse = await historical.json();
  assert.equal(history.snapshot.items[0].discovery?.isNew, false);
  const latest = await request("/api/trending");
  const live: TrendingResponse = await latest.json();
  assert.equal(live.snapshot.items[0].discovery?.consecutiveDays, 2);
});

test("accepted digest archive freezes exact request content despite later editorial changes", async () => {
  await syncSnapshot(env, now, source());
  let transmitted = "";
  const configured = { ...env, SERVERCHAN_SENDKEY: pushKey };
  await sendDailyNotification(configured, now, async (_input, init) => {
    transmitted = new URLSearchParams(String(init?.body)).get("desp") ?? "";
    return Response.json({ code: 0 });
  });
  const row = await env.DB.prepare("SELECT payload, accepted_at FROM digest_editions WHERE date = ?")
    .bind("2026-12-14").first<{ payload: string; accepted_at: string }>();
  assert.ok(row?.accepted_at);
  const edition = JSON.parse(row.payload);
  assert.equal(edition.desp, transmitted);
  assert.equal(edition.projects[0].project.summary, chinese);
  await env.DB.prepare("UPDATE snapshots SET payload = ?").bind(JSON.stringify({ date: "2026-12-14", items: [] })).run();
  const response = await handleRequest(new Request("https://demo.test/api/briefings?date=2026-12-14"), env);
  assert.equal(response.status, 200);
  const body = await response.json<{ edition: { desp: string }; acceptedAt: string }>();
  assert.equal(body.edition.desp, transmitted);
  assert.equal(body.acceptedAt, row.accepted_at);
});

test("retry uses frozen original message and does not expose unaccepted archives", async () => {
  await syncSnapshot(env, now, source());
  const configured = { ...env, SERVERCHAN_SENDKEY: pushKey };
  let original = "";
  await assert.rejects(() => sendDailyNotification(configured, now, async (_input, init) => {
    original = String(init?.body);
    return new Response("", { status: 429 });
  }), /429/);
  assert.equal((await handleRequest(new Request("https://demo.test/api/briefings?date=2026-12-14"), env)).status, 404);
  await env.DB.prepare("DELETE FROM snapshots").run();
  await sendDailyNotification(configured, now, async (_input, init) => {
    assert.equal(String(init?.body), original);
    return Response.json({ code: 0 });
  });
  assert.equal((await handleRequest(new Request("https://demo.test/api/briefings?date=2026-12-14"), env)).status, 200);
});

test("legacy sent messages are not reconstructed or resent as if archived", async () => {
  await syncSnapshot(env, now, source());
  await env.DB.prepare(`INSERT INTO notification_runs (day,kind,status,started_at,updated_at,lease_until)
    VALUES ('2026-12-14','digest','sent',?,?,0)`).bind(now.toISOString(), now.toISOString()).run();
  const result = await sendDailyNotification({ ...env, SERVERCHAN_SENDKEY: pushKey }, now, async () => {
    throw new Error("Must not resend legacy messages");
  });
  assert.equal(result.status, "skipped");
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS count FROM digest_editions").first<{ count: number }>())?.count, 0);
  assert.equal((await handleRequest(new Request("https://demo.test/api/briefings"), env)).status, 404);
});

test("rankings advertise only accepted briefing archives for the displayed date", async () => {
  const day = beijingDate(now);
  const tomorrow = new Date(now.getTime() + 86_400_000);
  const nextDay = beijingDate(tomorrow);
  await syncSnapshot(env, now, source());
  const ranking = async (query = ""): Promise<TrendingResponse> => {
    const response = await handleRequest(new Request(`https://demo.test/api/trending${query}`), env);
    assert.equal(response.status, 200);
    return response.json();
  };
  const configured = { ...env, SERVERCHAN_SENDKEY: pushKey };
  await assert.rejects(() => sendDailyNotification(configured, now, async () => new Response("", { status: 429 })), /429/);
  assert.equal((await ranking()).hasSentBriefing, false);
  await sendDailyNotification(configured, now, acceptPush);
  assert.equal((await ranking()).hasSentBriefing, true);

  await syncSnapshot(env, tomorrow, source(tomorrow));
  assert.equal((await ranking()).hasSentBriefing, false);
  assert.equal((await ranking(`?date=${nextDay}`)).hasSentBriefing, false);
  assert.equal((await ranking(`?date=${day}`)).hasSentBriefing, true);
  assert.equal((await ranking(`?mode=demo&date=${day}`)).hasSentBriefing, false);
});

test("all entries keep their original rank and summary previews do not split Unicode characters", () => {
  const longSummary = `${"中".repeat(84)}🚀后续说明`;
  const projects = Array.from({ length: 100 }, (_, index) => ({
    rank: index + 1, name: `owner/repo-${index}`, url: `https://github.com/owner/repo-${index}`,
    description: chinese, summary: longSummary, summaryKind: "generated" as const,
    language: "TypeScript", stars: null, forks: null, addedStars: null,
  }));
  const edition = createDigestEdition({
    date: "2026-12-14", status: "published", source: "community", items: projects,
    sourceUpdatedAt: now.toISOString(), fetchedAt: now.toISOString(), publishedAt: now.toISOString(),
  }, now);
  assert.equal(edition.projectCount, 100);
  assert.deepEqual(edition.projects.map(({ project }) => project), projects);
  assert.equal(edition.projects[0].text, `${"中".repeat(84)}🚀…`);
  assert.equal(edition.desp.match(/^### 原榜 #/gm)?.length, 100);
  assert.match(edition.desp, /### 原榜 #100 · \[owner\/repo-99\]/);
});

test("ServerChan receives and archives the full original order, including repositories sent yesterday", async () => {
  await syncSnapshot(env, now, source());
  const configured = { ...env, SERVERCHAN_SENDKEY: pushKey };
  await sendDailyNotification(configured, now, acceptPush);
  const tomorrow = new Date(now.getTime() + 86_400_000);
  await syncSnapshot(env, tomorrow, async () => Response.json({
    pubDate: tomorrow.toUTCString(),
    items: ["repo", "new-a", "new-b", "new-c"].map((name) => ({
      title: `owner/${name}`, url: `https://github.com/owner/${name}`, description: chinese,
    })),
  }));
  let transmitted = "";
  await sendDailyNotification(configured, tomorrow, async (_input, init) => {
    transmitted = new URLSearchParams(String(init?.body)).get("desp") ?? "";
    return Response.json({ code: 0 });
  });
  const saved = await env.DB.prepare("SELECT payload FROM digest_editions WHERE date = '2026-12-15'").first<{ payload: string }>();
  assert.ok(saved);
  const edition = JSON.parse(saved.payload) as ReturnType<typeof createDigestEdition>;
  assert.deepEqual(edition.projects.map(({ project }) => project.name), ["owner/repo", "owner/new-a", "owner/new-b", "owner/new-c"]);
  assert.deepEqual(edition.projects.map(({ project }) => project.rank), [1, 2, 3, 4]);
  assert.equal(edition.projects.some(({ previouslyPushed }) => previouslyPushed), false);
  assert.equal(transmitted, edition.desp);
  assert.match(transmitted, /相比昨日本站榜单，新上榜 3 个/);
  assert.match(transmitted, /### 原榜 #1 · \[owner\/repo\]\(https:\/\/github.com\/owner\/repo\)/);
  assert.match(transmitted, /### 原榜 #4 · \[owner\/new-c\]\(https:\/\/github.com\/owner\/new-c\)/);
});

test("Agent quick read only includes supported distinct scenarios and never changes the full ranking", () => {
  const inputs = [
    ["docs", "处理智能体工作流中的 PDF 和 Office 文档，转换为 Markdown 供下游使用。"],
    ["similar-docs", "将 PDF 文档转换为 Markdown，接入现有的智能体工作流。"],
    ["mobile", "为移动端 Agent 提供 MCP 工具，并可接入 Android 应用。"],
    ["mcp", "提供用于智能体的 MCP 服务端工具，方便统一管理开发流程。"],
    ["coding", "提供编码代理的命令行界面，可查看代码项目文件和当前会话。"],
    ["generic", "这是一套用于人工智能研究的通用工具，提供示例和开发者文档。"],
    ["limited", "提供用于智能体的 MCP 客户端，支持开发者调试流程。"],
    ["security", "用于红队的 MCP 服务端，面向智能体工作流和安全测试。"],
  ] as const;
  const snapshot: Snapshot = {
    date: "2026-12-14", status: "published", source: "community",
    sourceUpdatedAt: now.toISOString(), fetchedAt: now.toISOString(), publishedAt: now.toISOString(),
    items: inputs.map(([name, summary], index) => ({
      rank: index + 1, name: `owner/${name}`, url: `https://github.com/owner/${name}`,
      description: summary, summary, summaryKind: "generated", summaryLimited: name === "limited",
      language: null, stars: null, forks: null, addedStars: null,
    })),
  };
  const today = createDigestEdition(snapshot, now, { ...snapshot, date: "2026-12-12" });
  const quickRead = today.desp.split("## Agent 工程速读\n\n")[1]?.split("\n\n## 完整榜单")[0] ?? "";
  assert.deepEqual([...quickRead.matchAll(/^- \[(owner\/[^\]]+)\]/gm)].map((match) => match[1]),
    ["owner/docs", "owner/mobile", "owner/mcp"]);
  assert.match(quickRead, /一份样本验证转换结果/);
  assert.doesNotMatch(today.desp, /相比昨日|本期新增/);
  assert.deepEqual(today.projects.map(({ project }) => project.rank), [1, 2, 3, 4, 5, 6, 7, 8]);

  const excluded = createDigestEdition({ ...snapshot, items: snapshot.items.slice(-2).map((item, index) =>
    ({ ...item, rank: index + 1 })) }, now);
  assert.doesNotMatch(excluded.desp, /Agent 工程速读/);
});

test("health distinguishes availability, preparation and provider acceptance without leaking details", async () => {
  const request = (phase: string) => handleRequest(new Request(`https://demo.test/api/health?phase=${phase}`), { ...env, BUILD_REVISION: "test-revision" });
  assert.equal((await request("availability")).status, 200);
  assert.equal((await request("prepared")).status, 503);
  assert.equal((await request("invalid")).status, 400);
  const current = new Date();
  await syncSnapshot(env, current, source(current));
  const day = beijingDate(current);
  const first = `${day}T00:54:59.999Z`;
  await env.DB.prepare("UPDATE snapshots SET first_published_at = ? WHERE date = ?").bind(first, day).run();
  await syncSnapshot(env, current, source(current), true);
  const prepared = await request("prepared");
  assert.equal(prepared.status, 200);
  const report = await prepared.json<{ revision: string; checks: { prepared: boolean; accepted: boolean }; timing: { prepared: { status: string; recordedAt: string } } }>();
  assert.equal(report.revision, "test-revision");
  assert.equal(report.checks.prepared, true);
  assert.equal(report.checks.accepted, false);
  assert.deepEqual(report.timing.prepared, { status: "on_time", deadlineAt: `${day}T00:55:00.000Z`, recordedAt: first });
  assert.equal((await request("delivered")).status, 503);
  await sendDailyNotification({ ...env, SERVERCHAN_SENDKEY: pushKey }, current, acceptPush);
  await env.DB.prepare("UPDATE notification_runs SET updated_at = ? WHERE day = ? AND kind = 'digest'")
    .bind(`${day}T01:10:00.000Z`, day).run();
  assert.equal((await request("delivered")).status, 200);
  await env.DB.prepare("UPDATE notification_runs SET updated_at = ? WHERE day = ? AND kind = 'digest'")
    .bind(`${day}T01:10:00.001Z`, day).run();
  const late = await request("delivered");
  assert.equal(late.status, 503);
  const lateReport = await late.json<{ checks: { accepted: boolean }; timing: { delivered: { status: string } } }>();
  assert.equal(lateReport.checks.accepted, true);
  assert.equal(lateReport.timing.delivered.status, "late");
  await env.DB.prepare("UPDATE snapshots SET first_published_at = NULL WHERE date = ?").bind(day).run();
  const legacy = await request("prepared");
  assert.equal(legacy.status, 503);
  assert.equal((await legacy.json<{ timing: { prepared: { status: string } } }>()).timing.prepared.status, "unknown");
});
