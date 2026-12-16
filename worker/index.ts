import { AppError, validDate } from "../shared/data";
import { DEMO_DATES, demoSnapshot } from "../shared/demo";
import type { RunStatus, Snapshot, TrendingResponse } from "../shared/types";
import { fetchFeed, summaryConfigured, syncSnapshot } from "./service";
import type { Env } from "./service";
import { sendDailyNotification } from "./notifications";

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

export async function handleRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  try {
    if (url.pathname === "/api/admin/sync" || url.pathname === "/api/admin/notify") {
      if (request.method !== "POST") return json({ error: "仅支持 POST 请求" }, 405);
      if (!env.SYNC_TOKEN || env.SYNC_TOKEN.length < 24) throw new AppError("手动同步入口尚未配置", 503);
      if (request.headers.get("Authorization") !== `Bearer ${env.SYNC_TOKEN}`) {
        throw new AppError("没有同步权限", 401);
      }
      return json(url.pathname === "/api/admin/notify"
        ? await sendDailyNotification(env)
        : await syncSnapshot(env));
    }
    if (!["/api/trending", "/api/dates"].includes(url.pathname)) {
      throw new AppError("接口不存在", 404);
    }
    if (request.method !== "GET") return json({ error: "仅支持 GET 请求" }, 405);
    const mode = url.searchParams.get("mode") ?? "live";
    if (mode !== "demo" && mode !== "live") throw new AppError("无效的数据模式", 400);
    const date = url.searchParams.get("date");
    if (date && !validDate(date)) throw new AppError("日期格式无效", 400);

    if (url.pathname === "/api/dates") {
      if (mode === "demo") return json({ dates: DEMO_DATES });
      const rows = await env.DB.prepare("SELECT date FROM snapshots ORDER BY date DESC LIMIT 90").all<{ date: string }>();
      return json({ dates: rows.results.map((row) => row.date) });
    }
    if (mode === "demo") {
      const snapshot = demoSnapshot(date ?? undefined);
      if (!snapshot) throw new AppError("没有该日期的演示快照", 404);
      return json({ snapshot, lastRun: null, summaryConfigured: summaryConfigured(env) } satisfies TrendingResponse);
    }
    const row = date
      ? await env.DB.prepare("SELECT payload FROM snapshots WHERE date = ?").bind(date).first<{ payload: string }>()
      : await env.DB.prepare("SELECT payload FROM snapshots ORDER BY date DESC LIMIT 1").first<{ payload: string }>();
    if (date && !row) throw new AppError("该日期没有已发布快照", 404);
    const snapshot: Snapshot = row ? JSON.parse(row.payload) : await fetchFeed();
    const lastRun = await env.DB.prepare("SELECT status, started_at, error FROM sync_runs ORDER BY day DESC LIMIT 1").first<RunStatus>();
    return json({ snapshot, lastRun, summaryConfigured: summaryConfigured(env) } satisfies TrendingResponse);
  } catch (error) {
    console.error("api_error", url.pathname, error);
    return json({
      error: error instanceof AppError ? error.message : "服务暂不可用，请稍后重试；详细错误已记录在服务端",
    }, error instanceof AppError ? error.status : 502);
  }
}

export async function runScheduled(cron: string, env: Env, now = new Date(), fetcher: typeof fetch = fetch) {
  if (cron === "45 0 * * *") return syncSnapshot(env, now, fetcher);
  if (cron === "0 1 * * *") return sendDailyNotification(env, now, fetcher);
  if (cron === "5 1 * * *" || cron === "10 1 * * *") {
    try {
      await syncSnapshot(env, now, fetcher);
    } catch (error) {
      await sendDailyNotification(env, now, fetcher);
      throw error;
    }
    return sendDailyNotification(env, now, fetcher);
  }
  throw new AppError("未识别的定时规则，未执行同步或推送", 400);
}

export default {
  fetch: handleRequest,
  async scheduled(event, env) {
    await runScheduled(event.cron, env);
  },
} satisfies ExportedHandler<Env>;
