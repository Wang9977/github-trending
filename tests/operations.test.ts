import assert from "node:assert/strict";
import test from "node:test";
import { inspectService, inspectionRun, reportMonitorIssue } from "../scripts/monitor";
import { previousVersion, release, verifyRelease } from "../scripts/release";
import { assessTiming } from "../shared/timing";

const now = new Date("2026-12-19T01:20:00Z");
const previous = "12345678-1234-1234-1234-123456789abc";
const deployed = "12345678-1234-1234-1234-123456789abd";
const concurrent = "12345678-1234-1234-1234-123456789abe";
const status = JSON.stringify({ versions: [{ version_id: previous, percentage: 100 }] });
const statusFor = (id: string) => JSON.stringify({ versions: [{ version_id: id, percentage: 100 }] });
const deployOutput = `Uploaded github-trending-cn\nCurrent Version ID: ${deployed}\n`;

test("independent monitor detects missing job, wrong date and fake successful HTML", async () => {
  const healthy = { ok: true, phase: "delivered", date: "2026-12-19", checkedAt: now.toISOString(),
    checks: { database: "reachable", prepared: true, accepted: true },
    timing: { delivered: assessTiming("2026-12-19", "delivered", true, "2026-12-19T01:10:00Z", now) } };
  await inspectService("https://example.com", "delivered", async () => Response.json(healthy), now);
  await assert.rejects(() => inspectService("https://example.com", "delivered", async () => Response.json({ ...healthy, date: "2026-12-18" }), now), /未通过/);
  await assert.rejects(() => inspectService("https://example.com", "delivered", async () => Response.json({ ...healthy, checks: { ...healthy.checks, accepted: false } }), now), /未通过/);
  await assert.rejects(() => inspectService("https://example.com", "prepared", async () => new Response("<html>home</html>"), now), /非 JSON/);
  await assert.rejects(() => inspectService("https://secret:password@example.com", "availability", fetch, now), /无凭据/);
});

test("a late runner still reports a late completion and ignores pending before the cutoff", async () => {
  const delayed = new Date("2026-12-19T07:23:53Z");
  assert.equal(inspectionRun("delivered", delayed, true).delaySeconds, 21_833);
  assert.equal(inspectionRun("delivered", delayed, false).delaySeconds, null);
  const check = (at: Date, accepted: boolean, recordedAt: string | null) => inspectService("https://example.com", "delivered",
    async () => Response.json({
      ok: false, phase: "delivered", date: "2026-12-19", checkedAt: at.toISOString(),
      checks: { database: "reachable", prepared: true, accepted },
      timing: { delivered: assessTiming("2026-12-19", "delivered", accepted, recordedAt, at) },
    }, { status: 503 }), at);
  await assert.rejects(() => check(delayed, true, "2026-12-19T01:10:00.001Z"), /已完成但迟到/);
  await assert.rejects(() => check(delayed, false, null), /仍未完成/);
  assert.equal((await check(new Date("2026-12-19T01:09:59.999Z"), false, null)).result, "pending");
  assert.equal(assessTiming("2026-12-19", "prepared", false, null, new Date("2026-12-19T00:55:00Z")).status, "missing");
  assert.equal(assessTiming("2026-12-19", "prepared", true, "2026-12-19T00:55:00.001Z", delayed).status, "late");
});
test("monitor failure creates a deduplicated Issue and recovery closes only matching monitor Issues", async () => {
  const calls: { url: string; method: string; body: Record<string, unknown> }[] = [];
  let issues: unknown[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    if (!init?.method) return Response.json(issues);
    const body = JSON.parse(String(init.body));
    calls.push({ url: String(input), method: init.method, body });
    if (init.method === "POST") issues = [{ ...body, number: 7 }, { number: 8, title: "unrelated", body: "unrelated" }];
    return Response.json({ number: 7 });
  };
  await reportMonitorIssue("owner/repo", "test-token", "prepared", "Job never started", fetcher, now);
  await reportMonitorIssue("owner/repo", "test-token", "prepared", "Still missing", fetcher, now);
  await reportMonitorIssue("owner/repo", "test-token", "prepared", null, fetcher, now);
  assert.deepEqual(calls.map((call) => call.method), ["POST", "PATCH", "PATCH"]);
  assert.equal(calls[2].body.state, "closed");
  assert.ok(calls[2].url.endsWith("/7"));
  assert.ok(!JSON.stringify(calls).includes("test-token"));
});

test("monitor reporting failures are explicit", async () => {
  await assert.rejects(() => reportMonitorIssue("owner/repo", "test", "availability", "failure",
    async () => new Response("", { status: 403 }), now), /HTTP 403/);
});

test("release refuses to overwrite an unknown or gradual deployment", () => {
  assert.equal(previousVersion(status), previous);
  assert.throws(() => previousVersion('{"versions":[]}'), /无法确定/);
  assert.throws(() => previousVersion(JSON.stringify({ versions: [
    { version_id: previous, percentage: 50 }, { version_id: previous, percentage: 50 },
  ] })), /无法确定/);
});

test("verified release validates before migrations and preserves dashboard configuration", async () => {
  const commands: string[] = [];
  let verified = 0;
  const result = await release({
    revision: "abcdef1234",
    command: async (executable, args) => { commands.push([executable, ...args].join(" ")); return args.includes("status") ? status : ""; },
    baseline: async () => { commands.push("baseline"); },
    verify: async () => { verified++; },
  });
  assert.equal(result.previousVersion, previous);
  assert.deepEqual(commands.slice(0, 4), ["npm test", "npm run build", "npx wrangler deployments status --json", "baseline"]);
  assert.ok(commands[4].includes("migrations apply"));
  assert.ok(commands[5].includes("--keep-vars --var BUILD_REVISION:abcdef1234"));
  assert.equal(verified, 1);
});

test("preflight network failure never deploys or migrates", async () => {
  const commands: string[] = [];
  await assert.rejects(() => release({
    revision: "abcdef1234",
    command: async (_executable, args) => { commands.push(args.join(" ")); return args.includes("status") ? status : ""; },
    baseline: async () => { throw new Error("Network unavailable"); },
    verify: async () => { throw new Error("Must not verify"); },
  }), /Network unavailable/);
  assert.ok(!commands.some((command) => command.includes("migrations") || command.includes("--keep-vars")));
});

test("post-deploy failure retries verification then rolls back code and still reports failure", async () => {
  const commands: string[] = [];
  let attempts = 0;
  let preflights = 0;
  let statusChecks = 0;
  await assert.rejects(() => release({
    revision: "abcdef1234",
    command: async (_executable, args) => {
      commands.push(args.join(" "));
      if (args.includes("status")) return statusChecks++ === 0 ? status : statusFor(deployed);
      return args.includes("--keep-vars") ? deployOutput : "";
    },
    baseline: async () => { preflights++; },
    verify: async () => { attempts++; throw new Error("Revision mismatch"); },
    wait: async () => {},
  }), /代码已回滚/);
  assert.equal(attempts, 3);
  assert.equal(preflights, 2);
  assert.equal(statusChecks, 2);
  assert.ok(commands.at(-1)?.startsWith(`wrangler rollback ${previous} --yes`));
});

test("a failed deploy without a verifiable version never attempts automatic rollback", async () => {
  let rollbackAttempted = false;
  await assert.rejects(() => release({
    revision: "abcdef1234",
    command: async (_executable, args) => {
      if (args.includes("status")) return status;
      if (args.includes("--keep-vars")) throw new Error("Partial deployment failure");
      if (args.includes("rollback")) { rollbackAttempted = true; throw new Error("Cloud API unavailable"); }
      return "";
    },
    baseline: async () => {},
    verify: async () => { throw new Error("Must not verify"); },
  }), /无法确认本次 Worker 版本，未自动回滚/);
  assert.equal(rollbackAttempted, false);
});

test("a concurrent release is never rolled back by a failed smoke check", async () => {
  for (const activeStatus of [statusFor(concurrent), '{"versions":[]}']) {
    let statusChecks = 0;
    await assert.rejects(() => release({
      revision: "abcdef1234",
      command: async (_executable, args) => {
        assert.ok(!args.includes("rollback"));
        if (args.includes("status")) return statusChecks++ === 0 ? status : activeStatus;
        return args.includes("--keep-vars") ? deployOutput : "";
      },
      baseline: async () => {},
      verify: async () => { throw new Error("Revision mismatch"); },
      wait: async () => {},
    }), /未自动回滚/);
    assert.equal(statusChecks, 2);
  }
});

test("rollback failure is never reported as recovery", async () => {
  let statusChecks = 0;
  let rollbackAttempted = false;
  await assert.rejects(() => release({
    revision: "abcdef1234",
    command: async (_executable, args) => {
      if (args.includes("status")) return statusChecks++ === 0 ? status : statusFor(deployed);
      if (args.includes("--keep-vars")) return deployOutput;
      if (args.includes("rollback")) { rollbackAttempted = true; throw new Error("Cloud API unavailable"); }
      return "";
    },
    baseline: async () => {},
    verify: async () => { throw new Error("Revision mismatch"); },
    wait: async () => {},
  }), /自动回滚或回滚后验证也失败/);
  assert.equal(rollbackAttempted, true);
});

test("smoke checks require the exact revision and correct asset types", async () => {
  const fetcher: typeof fetch = async (input) => {
    const path = new URL(String(input)).pathname;
    if (path === "/api/health") return Response.json({ ok: true, revision: "abcdef1234" });
    if (path === "/api/trending") return Response.json({ snapshot: { items: [{}] } });
    if (path === "/") return new Response('<script src="/assets/app.js"></script>');
    return new Response("export {}", { headers: { "Content-Type": "application/javascript" } });
  };
  await verifyRelease("abcdef1234", ["/assets/app.js"], fetcher);
  await assert.rejects(() => verifyRelease("other-revision", ["/assets/app.js"], fetcher), /版本或健康/);
  await assert.rejects(() => verifyRelease("abcdef1234", ["/assets/missing.js"], fetcher), /没有引用/);
});
