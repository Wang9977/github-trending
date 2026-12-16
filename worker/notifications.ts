import { AppError, beijingDate, isRecord, validSummary } from "../shared/data";
import type { Snapshot } from "../shared/types";
import type { Env } from "./service";

type NotificationKind = "digest" | "delay";
type DeliveryStatus = "sending" | "sent" | "failed" | "unknown";

interface Delivery {
  status: DeliveryStatus;
  attempts: number;
}

interface Message {
  title: string;
  desp: string;
}

const SITE_URL = "https://github-trending-cn.491988016.workers.dev/";
const MAX_ATTEMPTS = 3;

function markdownText(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/[\\`*_{}[\]<>]/g, "\\$&");
}

export function digestMessage(snapshot: Snapshot): Message {
  if (snapshot.status !== "published" || snapshot.source !== "community" || !snapshot.items.length ||
      !snapshot.items.every((item, index) =>
        validSummary(item.summary) && item.rank === index + 1 &&
        /^[\w.-]+\/[\w.-]+$/.test(item.name) && item.url === `https://github.com/${item.name}`)) {
    throw new AppError("中文快照完整性校验未通过，未发送早报");
  }
  const projects = snapshot.items.slice(0, 5).map((item) =>
    `### ${item.rank}. [${markdownText(item.name)}](${item.url})\n\n${markdownText(item.summary ?? "")}`);
  const sourceTime = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date(snapshot.sourceUpdatedAt));
  return {
    title: `开源早报｜${snapshot.date}｜${snapshot.items.length}个项目`,
    desp: [
      `今日中文榜单共 ${snapshot.items.length} 个项目，以下为 Top 5。`,
      ...projects,
      `[查看完整榜单](${SITE_URL})`,
      `源数据时间：${sourceTime}（北京时间）。保留 GitHub Trending 上游顺序，中文简介由模型整理。`,
    ].join("\n\n"),
  };
}

async function failDelivery(
  env: Env, day: string, kind: NotificationKind, status: "failed" | "unknown", message: string,
): Promise<never> {
  await env.DB.prepare(`
    UPDATE notification_runs SET status = ?, updated_at = ?, lease_until = 0, error = ?
    WHERE day = ? AND kind = ?
  `).bind(status, new Date().toISOString(), message, day, kind).run();
  console.error(JSON.stringify({ event: "wechat_delivery_failed", day, kind, status, error: message }));
  throw new AppError(message);
}

export async function sendDailyNotification(env: Env, now = new Date(), fetcher: typeof fetch = fetch) {
  const day = beijingDate(now);
  const sendKey = env.SERVERCHAN_SENDKEY?.trim();
  if (!sendKey) {
    console.info(JSON.stringify({ event: "wechat_disabled", day, reason: "SERVERCHAN_SENDKEY 未配置" }));
    return { status: "disabled" as const, date: day };
  }
  if (!/^SCT[A-Za-z0-9_-]+$/.test(sendKey) || sendKey.length > 256) {
    throw new AppError("微信推送需要 SCT 开头的 Server酱Turbo SendKey，请检查服务端机密", 503);
  }

  const sentDigest = await env.DB.prepare(
    "SELECT status FROM notification_runs WHERE day = ? AND kind = 'digest' AND status = 'sent'",
  ).bind(day).first();
  if (sentDigest) return { status: "skipped" as const, date: day, kind: "digest" as const };

  const row = await env.DB.prepare("SELECT payload FROM snapshots WHERE date = ?")
    .bind(day).first<{ payload: string }>();
  const snapshot: Snapshot | null = row ? JSON.parse(row.payload) : null;
  if (snapshot && snapshot.date !== day) throw new AppError("快照日期不一致，未发送早报");
  const kind: NotificationKind = snapshot ? "digest" : "delay";
  const message: Message = snapshot ? digestMessage(snapshot) : {
    title: `开源早报｜${day}｜更新稍有延迟`,
    desp: `今天的中文榜单尚未准备完成，不会将旧榜单作为今日数据发送。更新成功后会补发一条早报。\n\n[查看网站当前状态](${SITE_URL})`,
  };

  await env.DB.prepare(`
    UPDATE notification_runs SET status = 'unknown', updated_at = ?, lease_until = 0,
      error = '上次发送未记录最终结果，请先到服务商核对，避免重复发送'
    WHERE day = ? AND kind = ? AND status = 'sending' AND lease_until <= ?
  `).bind(now.toISOString(), day, kind, now.getTime()).run();
  const claim = await env.DB.prepare(`
    INSERT INTO notification_runs (day, kind, status, started_at, updated_at, lease_until)
    VALUES (?, ?, 'sending', ?, ?, ?)
    ON CONFLICT(day, kind) DO UPDATE SET
      status = 'sending', started_at = excluded.started_at, updated_at = excluded.updated_at,
      lease_until = excluded.lease_until, attempts = notification_runs.attempts + 1, error = NULL
    WHERE notification_runs.status = 'failed' AND notification_runs.attempts < ?
  `).bind(day, kind, now.toISOString(), now.toISOString(), now.getTime() + 90_000, MAX_ATTEMPTS).run();
  if (claim.meta.changes === 0) {
    const existing = await env.DB.prepare("SELECT status, attempts FROM notification_runs WHERE day = ? AND kind = ?")
      .bind(day, kind).first<Delivery>();
    if (existing?.status === "sent") return { status: "skipped" as const, date: day, kind };
    if (existing?.status === "sending") {
      console.info(JSON.stringify({ event: "wechat_delivery_in_progress", day, kind }));
      return { status: "in_progress" as const, date: day, kind };
    }
    if (existing?.status === "unknown") {
      throw new AppError("上次微信推送结果未知，已停止自动重发，请先到服务商核对");
    }
    throw new AppError("微信推送已达到当日重试上限，请查看 notification_runs 和服务商记录");
  }

  let response: Response;
  try {
    response = await fetcher(`https://sctapi.ftqq.com/${sendKey}.send`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ title: message.title, desp: message.desp }),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return failDelivery(env, day, kind, "unknown", "微信推送未获得明确响应，可能已经发送，请到服务商核对后再重试");
  }
  if (!response.ok) {
    const status = response.status >= 400 && response.status < 500 ? "failed" : "unknown";
    return failDelivery(env, day, kind, status, `微信推送服务返回 HTTP ${response.status}，未确认送达`);
  }
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    return failDelivery(env, day, kind, "unknown", "微信推送返回无效 JSON，发送结果未知，请先到服务商核对");
  }
  if (!isRecord(result) || typeof result.code !== "number") {
    return failDelivery(env, day, kind, "unknown", "微信推送响应缺少有效 code，发送结果未知，请先到服务商核对");
  }
  if (result.code !== 0) {
    return failDelivery(env, day, kind, "failed", `微信推送服务拒绝请求（code ${result.code}）`);
  }
  await env.DB.prepare(`
    UPDATE notification_runs SET status = 'sent', updated_at = ?, lease_until = 0, error = NULL
    WHERE day = ? AND kind = ?
  `).bind(new Date().toISOString(), day, kind).run();
  console.info(JSON.stringify({ event: "wechat_delivery_accepted", day, kind }));
  return { status: "sent" as const, date: day, kind };
}
