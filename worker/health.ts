import { AppError, beijingDate } from "../shared/data";
import { assessTiming } from "../shared/timing";
import type { Snapshot } from "../shared/types";
import type { Env } from "./service";

export async function healthReport(env: Env, phase: string, now = new Date()) {
  if (phase !== "availability" && phase !== "prepared" && phase !== "delivered") throw new AppError("无效的巡检阶段", 400);
  const date = beijingDate(now);
  const [snapshot, notification] = await Promise.all([
    env.DB.prepare("SELECT date, payload, first_published_at FROM snapshots ORDER BY date DESC LIMIT 1")
      .first<{ date: string; payload: string; first_published_at: string | null }>(),
    env.DB.prepare("SELECT status, updated_at FROM notification_runs WHERE day = ? AND kind = 'digest'")
      .bind(date).first<{ status: string; updated_at: string }>(),
  ]);
  const payload: Snapshot | null = snapshot ? JSON.parse(snapshot.payload) : null;
  const prepared = Boolean(snapshot?.date === date && payload?.status === "published" && payload.items.length);
  const accepted = notification?.status === "sent";
  const timing = {
    prepared: assessTiming(date, "prepared", prepared, prepared ? snapshot?.first_published_at ?? null : null, now),
    delivered: assessTiming(date, "delivered", accepted, accepted ? notification.updated_at : null, now),
  };
  return {
    ok: phase === "availability" || (prepared && timing[phase].status === "on_time"),
    phase, date, checkedAt: now.toISOString(), revision: env.BUILD_REVISION ?? "unversioned",
    checks: { database: "reachable", snapshotDate: snapshot?.date ?? null, prepared, accepted },
    timing,
  };
}
