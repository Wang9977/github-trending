import { AppError, SITE_URL, beijingDate, isRecord, snapshotPath, validSummary } from "../shared/data";
import type { DigestEdition, Repository, Snapshot } from "../shared/types";
import type { Env } from "./service";
import { decorateSnapshot, discoveryLabel, selectHighlights, shiftDate } from "../shared/discovery";
import { readHistory } from "./history";

type NotificationKind = "digest" | "delay" | "admin";
type DeliveryStatus = "sending" | "sent" | "failed" | "unknown";

interface Delivery {
  status: DeliveryStatus;
  attempts: number;
}

interface Message {
  title: string;
  desp: string;
}

const MAX_ATTEMPTS = 3;

function markdownText(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/[\\`*_{}[\]<>]/g, "\\$&");
}

export function selectDeliveryProjects(items: Repository[], previous: Set<string>): Repository[] {
  const unseen = items.filter((item) => !previous.has(item.name.toLowerCase()));
  const first = selectHighlights(unseen);
  if (first.length === 3) return first;
  return [...first, ...selectHighlights(items.filter((item) => previous.has(item.name.toLowerCase())), 3 - first.length)];
}

export function createDigestEdition(snapshot: Snapshot, previous = new Set<string>(), now = new Date()): DigestEdition {
  if (snapshot.status !== "published" || snapshot.source !== "community" || !snapshot.items.length ||
      !snapshot.items.every((item, index) =>
        validSummary(item.summary) && item.rank === index + 1 &&
        /^[\w.-]+\/[\w.-]+$/.test(item.name) && item.url === `https://github.com/${item.name}`)) {
    throw new AppError("中文快照完整性校验未通过，未发送早报");
  }
  const selected = selectDeliveryProjects(snapshot.items, previous).map((item) => {
    const text = item.summary ?? "";
    return { project: item, text: text.length > 85 ? `${text.slice(0, 85)}…` : text,
      previouslyPushed: previous.has(item.name.toLowerCase()) };
  });
  const projects = selected.map(({ project: item, text, previouslyPushed }) => {
    const label = discoveryLabel(item);
    return `### [${markdownText(item.name)}](${item.url}) · 原榜 #${item.rank}${label ? ` · ${label}` : ""}${previouslyPushed ? " · 近7日已推，再次上榜" : ""}\n\n${markdownText(text)}${item.summaryLimited ? "（资料有限）" : ""}`;
  });
  const sourceTime = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date(snapshot.sourceUpdatedAt));
  return {
    version: 1, date: snapshot.date, sourceUpdatedAt: snapshot.sourceUpdatedAt,
    createdAt: now.toISOString(), projectCount: snapshot.items.length, projects: selected,
    title: `开源早报｜${snapshot.date}｜${snapshot.items.length}个项目`,
    desp: [
      `今日共 ${snapshot.items.length} 个项目，为你速览其中 ${projects.length} 个。优先近7日推送档案中未推过的项目，再按新收录、资料完整性和用途整理，不是 GitHub 推荐排名；再次推荐不表示有新版本。`,
      ...projects,
      `[查看实际早报档案](${SITE_URL}?date=${snapshot.date}&tab=sent)`,
      `[查看 ${snapshot.date} 完整榜单](${new URL(snapshotPath(snapshot.date, "live", "all"), SITE_URL)})`,
      `源数据时间：${sourceTime}（北京时间）。保留 GitHub Trending 上游顺序，中文简介由模型整理。`,
    ].join("\n\n"),
  };
}

export function digestMessage(snapshot: Snapshot): Message {
  const { title, desp } = createDigestEdition(snapshot);
  return { title, desp };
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

  const archived = await env.DB.prepare("SELECT payload FROM digest_editions WHERE date = ?")
    .bind(day).first<{ payload: string }>();
  const existing: DigestEdition | null = archived ? JSON.parse(archived.payload) : null;
  const row = existing ? null : await env.DB.prepare("SELECT payload FROM snapshots WHERE date = ?")
    .bind(day).first<{ payload: string }>();
  const saved: Snapshot | null = row ? JSON.parse(row.payload) : null;
  const snapshot = saved ? decorateSnapshot(saved, await readHistory(env.DB, day, 8)) : null;
  if (snapshot && snapshot.date !== day) throw new AppError("快照日期不一致，未发送早报");
  if (existing && existing.date !== day) throw new AppError("推送档案日期不一致，未发送早报");
  let edition = existing;
  if (snapshot && !edition) {
    const recent = await env.DB.prepare("SELECT payload FROM digest_editions WHERE date >= ? AND date < ? AND accepted_at IS NOT NULL")
      .bind(shiftDate(day, -7), day)
      .all<{ payload: string }>();
    const previous = new Set<string>();
    for (const entry of recent.results) {
      const old: DigestEdition = JSON.parse(entry.payload);
      old.projects.forEach(({ project }) => previous.add(project.name.toLowerCase()));
    }
    edition = createDigestEdition(snapshot, previous, now);
  }
  const kind: NotificationKind = edition ? "digest" : "delay";
  const message: Message = edition ? { title: edition.title, desp: edition.desp } : {
    title: `开源早报｜${day}｜更新稍有延迟`,
    desp: `今天的中文榜单尚未准备完成，不会将旧榜单作为今日数据发送。更新成功后会补发一条早报。\n\n[查看网站当前状态](${SITE_URL})`,
  };
  return deliverMessage(env, day, kind, message, sendKey, now, fetcher, edition ?? undefined);
}

async function deliverMessage(
  env: Env, day: string, kind: NotificationKind, message: Message,
  sendKey: string, now: Date, fetcher: typeof fetch,
  edition?: DigestEdition,
) {
  await env.DB.prepare(`
    UPDATE notification_runs SET status = 'unknown', updated_at = ?, lease_until = 0,
      error = '上次发送未记录最终结果，请先到服务商核对，避免重复发送'
    WHERE day = ? AND kind = ? AND status = 'sending' AND lease_until <= ?
  `).bind(now.toISOString(), day, kind, now.getTime()).run();
  const claimStatement = env.DB.prepare(`
    INSERT INTO notification_runs (day, kind, status, started_at, updated_at, lease_until)
    VALUES (?, ?, 'sending', ?, ?, ?)
    ON CONFLICT(day, kind) DO UPDATE SET
      status = 'sending', started_at = excluded.started_at, updated_at = excluded.updated_at,
      lease_until = excluded.lease_until, attempts = notification_runs.attempts + 1, error = NULL
    WHERE notification_runs.status = 'failed' AND notification_runs.attempts < ?
  `).bind(day, kind, now.toISOString(), now.toISOString(), now.getTime() + 90_000, MAX_ATTEMPTS);
  const [claim, frozen] = edition ? await env.DB.batch<{ payload: string }>([
    env.DB.prepare(`
      INSERT INTO digest_editions (date, payload, created_at)
      SELECT ?, ?, ?
      WHERE NOT EXISTS (
        SELECT 1 FROM notification_runs WHERE day = ? AND kind = ?
          AND NOT (status = 'failed' AND attempts < ?)
      )
      ON CONFLICT(date) DO NOTHING
    `).bind(day, JSON.stringify(edition), edition.createdAt, day, kind, MAX_ATTEMPTS),
    claimStatement,
    env.DB.prepare("SELECT payload FROM digest_editions WHERE date = ?").bind(day),
  ]).then(([, claimed, stored]) => [claimed, stored.results[0]] as const) : [await claimStatement.run(), undefined] as const;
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

  if (edition) {
    if (!frozen) return failDelivery(env, day, kind, "failed", "推送档案未保存，未请求微信服务");
    try {
      const saved: DigestEdition = JSON.parse(frozen.payload);
      message = { title: saved.title, desp: saved.desp };
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return failDelivery(env, day, kind, "failed", "推送档案无法解析，未请求微信服务");
    }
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
  const acceptedAt = new Date().toISOString();
  await env.DB.batch([env.DB.prepare(`
    UPDATE notification_runs SET status = 'sent', updated_at = ?, lease_until = 0, error = NULL
    WHERE day = ? AND kind = ?
  `).bind(acceptedAt, day, kind), ...(kind === "digest" ? [
    env.DB.prepare("UPDATE digest_editions SET accepted_at = ? WHERE date = ? AND accepted_at IS NULL").bind(acceptedAt, day),
  ] : [])]);
  console.info(JSON.stringify({ event: "wechat_delivery_accepted", day, kind }));
  return { status: "sent" as const, date: day, kind };
}

export async function sendAdminAlert(env: Env, cron: string, error: unknown, now = new Date(), fetcher: typeof fetch = fetch) {
  const key = (env.ADMIN_SERVERCHAN_SENDKEY ?? env.SERVERCHAN_SENDKEY)?.trim();
  if (!key) {
    console.error(JSON.stringify({ event: "admin_alert_disabled", day: beijingDate(now), reason: "未配置管理员推送通道" }));
    return { status: "disabled" as const };
  }
  if (!/^SCT[A-Za-z0-9_-]+$/.test(key) || key.length > 256) throw new AppError("管理员告警 SendKey 格式无效", 503);
  let detail = error instanceof AppError ? error.message : "任务发生异常，请查看 Cloudflare 服务端日志";
  for (const secret of [env.AI_API_KEY, env.SYNC_TOKEN, env.SERVERCHAN_SENDKEY, env.ADMIN_SERVERCHAN_SENDKEY]) {
    if (secret) detail = detail.split(secret).join("[已隐藏]");
  }
  const day = beijingDate(now);
  return deliverMessage(env, day, "admin", {
    title: `管理告警｜开源早报｜${day}`,
    desp: `定时任务执行失败，规则：${markdownText(cron)}（UTC）。\n\n原因：${markdownText(detail.slice(0, 500))}\n\n现有成功榜单保留不变。请核对 sync_runs、notification_runs 和服务端日志。当天管理告警去重；后续错误仍记录日志。\n\n[查看网站](${SITE_URL})`,
  }, key, now, fetcher);
}
