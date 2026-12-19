import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beijingDate, isRecord, SITE_URL } from "../shared/data";

export type MonitorPhase = "availability" | "prepared" | "delivered";
const MARKER = "<!-- opensource-daily-independent-monitor -->";

export async function inspectService(base: string, phase: MonitorPhase, fetcher: typeof fetch = fetch, now = new Date()) {
  const url = new URL("/api/health", base);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("巡检仅支持无凭据的 HTTPS 网站地址");
  url.searchParams.set("phase", phase);
  const response = await fetcher(url, { signal: AbortSignal.timeout(20_000), redirect: "error", cache: "no-store" });
  let report: unknown;
  try { report = await response.json(); } catch { throw new Error(`巡检 ${phase} 返回非 JSON 响应（HTTP ${response.status}）`); }
  if (!response.ok || !isRecord(report) || report.ok !== true || report.phase !== phase ||
      report.date !== beijingDate(now) || !isRecord(report.checks) || report.checks.database !== "reachable" ||
      (phase !== "availability" && report.checks.prepared !== true) ||
      (phase === "delivered" && report.checks.accepted !== true)) {
    throw new Error(`巡检 ${phase} 未通过（HTTP ${response.status}）：当天榜单或推送受理状态不满足要求`);
  }
  return report;
}

export async function reportMonitorIssue(
  repository: string, token: string, phase: MonitorPhase, failure: string | null,
  fetcher: typeof fetch = fetch, now = new Date(),
) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error("GitHub 仓库名称无效");
  const root = `https://api.github.com/repos/${repository}/issues`;
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "opensource-daily-monitor" };
  const list = await fetcher(`${root}?state=open&per_page=100`, { headers, signal: AbortSignal.timeout(20_000) });
  if (!list.ok) throw new Error(`读取巡检 Issue 失败（HTTP ${list.status}）`);
  const issues: unknown = await list.json();
  if (!Array.isArray(issues)) throw new Error("GitHub Issue 列表结构异常");
  const prefix = `[巡检:${phase}]`;
  const existing = issues.filter((item): item is Record<string, unknown> & { number: number } =>
    isRecord(item) && typeof item.number === "number" && typeof item.title === "string" &&
    item.title.startsWith(prefix) && typeof item.body === "string" && item.body.includes(MARKER));
  const payload = failure ? {
    title: `${prefix} 开源早报运行异常`,
    body: `${MARKER}\n\n独立巡检未通过。\n\n- 阶段：${phase}\n- 北京日期：${beijingDate(now)}\n- 最近检查：${now.toISOString()}\n- 结果：${failure.slice(0, 1000)}\n\n此检查由 GitHub Actions 执行，不依赖站点自己的定时任务。请核对 Cloudflare 调度、生成及推送记录。服务商受理不代表手机已读。恢复后后续巡检会关闭本 Issue。`,
  } : null;
  const requests = payload ? [{ url: existing[0] ? `${root}/${existing[0].number}` : root, method: existing[0] ? "PATCH" : "POST", body: payload }] :
    existing.map((item) => ({ url: `${root}/${item.number}`, method: "PATCH", body: { state: "closed", state_reason: "completed" } }));
  for (const request of requests) {
    const response = await fetcher(request.url, {
      method: request.method, headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(request.body), signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`更新巡检 Issue 失败（HTTP ${response.status}）`);
  }
}

async function main() {
  const phase = process.argv[2] ?? "availability";
  if (!["availability", "prepared", "delivered"].includes(phase)) throw new Error("巡检阶段必须为 availability、prepared 或 delivered");
  const typedPhase = phase as MonitorPhase;
  const token = process.env.GITHUB_TOKEN;
  const repository = process.env.GITHUB_REPOSITORY;
  if (process.env.GITHUB_ACTIONS === "true" && (!token || !repository)) throw new Error("外部巡检缺少 GitHub Issue 报告权限");
  let failure: string | null = null;
  try {
    const report = await inspectService(process.env.MONITOR_BASE_URL ?? SITE_URL, typedPhase);
    console.info(JSON.stringify(report));
  } catch (error) {
    failure = error instanceof Error ? error.message : "巡检请求失败";
    console.error(failure);
  }
  if (token && repository) await reportMonitorIssue(repository, token, typedPhase, failure);
  if (failure) throw new Error("独立巡检失败，详情见日志和巡检 Issue（配置了报告权限时）");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : "巡检异常"); process.exitCode = 1; });
}
