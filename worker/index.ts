import { AppError, beijingDate, validDate } from "../shared/data";
import { DEMO_DATES, demoSnapshot } from "../shared/demo";
import type { RunStatus, Snapshot, TrendingResponse, UpdateStatus } from "../shared/types";
import { dailyModelLimit, fetchFeed, summaryConfigured, syncSnapshot } from "./service";
import type { Env } from "./service";
import { sendAdminAlert, sendDailyNotification } from "./notifications";
import { decorateSnapshot, weeklyReport } from "../shared/discovery";
import { readHistory } from "./history";
import { parseTopics, renderFeed } from "./feed";
import { healthReport } from "./health";
import type { AcceptedBriefing, DigestEdition } from "../shared/types";

async function updateStatus(env: Env, now = new Date()): Promise<UpdateStatus> {
  const date = beijingDate(now);
  const [snapshot, run, notification] = await Promise.all([
    env.DB.prepare("SELECT date FROM snapshots WHERE date = ?").bind(date).first(),
    env.DB.prepare("SELECT status FROM sync_runs WHERE day = ?").bind(date).first<{ status: string }>(),
    env.DB.prepare("SELECT status FROM notification_runs WHERE day = ? AND kind = 'digest'")
      .bind(date).first<{ status: "sent" | "sending" | "failed" | "unknown" }>(),
  ]);
  return {
    date,
    state: snapshot ? "ready" : run?.status === "running" ? "updating" :
      run?.status === "failed" || now.getTime() >= new Date(`${date}T09:00:00+08:00`).getTime() ? "delayed" : "scheduled",
    notification: notification?.status === "sent" ? "accepted" :
      notification?.status ?? (env.SERVERCHAN_SENDKEY?.trim() ? "pending" : "disabled"),
  };
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

export async function handleRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  try {
    if (url.pathname === "/api/health") {
      if (request.method !== "GET") return json({ error: "仅支持 GET 请求" }, 405);
      const report = await healthReport(env, url.searchParams.get("phase") ?? "availability");
      return json(report, report.ok ? 200 : 503);
    }
    if (["/api/admin/sync", "/api/admin/notify", "/api/admin/status"].includes(url.pathname)) {
      const method = url.pathname.endsWith("/status") ? "GET" : "POST";
      if (request.method !== method) return json({ error: `仅支持 ${method} 请求` }, 405);
      if (!env.SYNC_TOKEN || env.SYNC_TOKEN.length < 24) throw new AppError("手动同步入口尚未配置", 503);
      if (request.headers.get("Authorization") !== `Bearer ${env.SYNC_TOKEN}`) {
        throw new AppError("没有同步权限", 401);
      }
      if (method === "GET") return json({
        update: await updateStatus(env),
        sync: (await env.DB.prepare("SELECT day, status, started_at, attempts, error FROM sync_runs ORDER BY day DESC LIMIT 7").all()).results,
        notifications: (await env.DB.prepare("SELECT day, kind, status, attempts, error FROM notification_runs ORDER BY day DESC LIMIT 21").all()).results,
        modelBudget: {
          dailyLimit: dailyModelLimit(env),
          recentUsage: (await env.DB.prepare("SELECT day, requests FROM model_usage ORDER BY day DESC LIMIT 7").all()).results,
        },
        adminAlertsConfigured: Boolean(env.ADMIN_SERVERCHAN_SENDKEY?.trim() || env.SERVERCHAN_SENDKEY?.trim()),
      });
      return json(url.pathname === "/api/admin/notify"
        ? await sendDailyNotification(env)
        : await syncSnapshot(env));
    }
    if (!["/api/trending", "/api/dates", "/api/weekly", "/api/feed", "/api/briefings"].includes(url.pathname)) {
      throw new AppError("接口不存在", 404);
    }
    if (request.method !== "GET") return json({ error: "仅支持 GET 请求" }, 405);
    const mode = url.searchParams.get("mode") ?? "live";
    if (mode !== "demo" && mode !== "live") throw new AppError("无效的数据模式", 400);
    const date = url.searchParams.get("date");
    if (date && !validDate(date)) throw new AppError("日期格式无效", 400);
    if (url.pathname === "/api/briefings") {
      if (mode === "demo") throw new AppError("演示模式没有真实推送档案", 400);
      const row = date
        ? await env.DB.prepare("SELECT payload, accepted_at FROM digest_editions WHERE date = ? AND accepted_at IS NOT NULL")
          .bind(date).first<{ payload: string; accepted_at: string }>()
        : await env.DB.prepare("SELECT payload, accepted_at FROM digest_editions WHERE accepted_at IS NOT NULL ORDER BY date DESC LIMIT 1")
          .first<{ payload: string; accepted_at: string }>();
      if (!row) throw new AppError("没有已受理的推送档案；启用此功能前的早报不会由当前榜单倒推重建。", 404);
      const edition: DigestEdition = JSON.parse(row.payload);
      return json({ edition, acceptedAt: row.accepted_at } satisfies AcceptedBriefing);
    }
    if (url.pathname === "/api/weekly" || url.pathname === "/api/feed") {
      if (mode === "demo") throw new AppError("演示模式不提供真实周报或订阅", 400);
      const latest = await env.DB.prepare("SELECT date FROM snapshots ORDER BY date DESC LIMIT 1").first<{ date: string }>();
      if (!latest) throw new AppError("还没有已发布快照，暂不能生成周报或订阅", 404);
      const end = date ?? latest.date;
      const snapshots = await readHistory(env.DB, end, url.pathname === "/api/feed" ? 14 : 7);
      if (!snapshots.length) throw new AppError("该时间段没有已发布数据", 404);
      if (url.pathname === "/api/weekly") return json(weeklyReport(snapshots, end));
      const interests = parseTopics(url.searchParams.get("topics"));
      return new Response(renderFeed(snapshots, url.searchParams.get("period") ?? "daily", interests, end), {
        headers: { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" },
      });
    }

    if (url.pathname === "/api/dates") {
      if (mode === "demo") return json({ dates: DEMO_DATES });
      const rows = await env.DB.prepare("SELECT date FROM snapshots ORDER BY date DESC LIMIT 90").all<{ date: string }>();
      return json({ dates: rows.results.map((row) => row.date) });
    }
    if (mode === "demo") {
      const snapshot = demoSnapshot(date ?? undefined);
      if (!snapshot) throw new AppError("没有该日期的演示快照", 404);
      return json({ snapshot: decorateSnapshot(snapshot, []), hasSentBriefing: false, lastRun: null, summaryConfigured: summaryConfigured(env), update: await updateStatus(env) } satisfies TrendingResponse);
    }
    const row = date
      ? await env.DB.prepare("SELECT payload FROM snapshots WHERE date = ?").bind(date).first<{ payload: string }>()
      : await env.DB.prepare("SELECT payload FROM snapshots ORDER BY date DESC LIMIT 1").first<{ payload: string }>();
    if (date && !row) throw new AppError("该日期没有已发布快照", 404);
    const snapshot: Snapshot = row ? JSON.parse(row.payload) : await fetchFeed();
    const lastRun = date
      ? await env.DB.prepare("SELECT status, started_at, NULL AS error FROM sync_runs WHERE day = ?").bind(date).first<RunStatus>()
      : await env.DB.prepare("SELECT status, started_at, NULL AS error FROM sync_runs ORDER BY day DESC LIMIT 1").first<RunStatus>();
    const [history, update, briefing] = await Promise.all([
      readHistory(env.DB, snapshot.date, 8),
      updateStatus(env),
      snapshot.status === "published"
        ? env.DB.prepare("SELECT 1 FROM digest_editions WHERE date = ? AND accepted_at IS NOT NULL").bind(snapshot.date).first()
        : null,
    ]);
    return json({ snapshot: decorateSnapshot(snapshot, history), hasSentBriefing: Boolean(briefing), lastRun, summaryConfigured: summaryConfigured(env), update } satisfies TrendingResponse);
  } catch (error) {
    console.error("api_error", url.pathname, error);
    return json({
      error: error instanceof AppError ? error.message : "服务暂不可用，请稍后重试；详细错误已记录在服务端",
    }, error instanceof AppError ? error.status : 502);
  }
}

async function performScheduled(cron: string, env: Env, now: Date, fetcher: typeof fetch) {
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

export async function runScheduled(cron: string, env: Env, now = new Date(), fetcher: typeof fetch = fetch, scheduledTime = now.getTime()) {
  const scheduledDate = beijingDate(new Date(scheduledTime));
  const actualDate = beijingDate(now);
  if (scheduledDate !== actualDate) {
    console.warn(JSON.stringify({ event: "cross_day_cron_skipped", cron, scheduledDate, actualDate }));
    return { status: "skipped" as const, date: scheduledDate };
  }
  try {
    return await performScheduled(cron, env, now, fetcher);
  } catch (error) {
    try {
      await sendAdminAlert(env, cron, error, now, fetcher);
    } catch (alertError) {
      console.error("admin_alert_failed", alertError instanceof AppError ? alertError.message : "请检查服务端日志");
    }
    throw error;
  }
}

export default {
  fetch: handleRequest,
  async scheduled(event, env) {
    await runScheduled(event.cron, env, new Date(), fetch, event.scheduledTime);
  },
} satisfies ExportedHandler<Env>;
