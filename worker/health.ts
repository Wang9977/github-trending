import { AppError, beijingDate } from "../shared/data";
import type { Snapshot } from "../shared/types";
import type { Env } from "./service";

export async function healthReport(env: Env, phase: string, now = new Date()) {
  if (!["availability", "prepared", "delivered"].includes(phase)) throw new AppError("无效的巡检阶段", 400);
  const date = beijingDate(now);
  const [snapshot, notification] = await Promise.all([
    env.DB.prepare("SELECT date, payload FROM snapshots ORDER BY date DESC LIMIT 1").first<{ date: string; payload: string }>(),
    env.DB.prepare("SELECT status FROM notification_runs WHERE day = ? AND kind = 'digest'").bind(date).first<{ status: string }>(),
  ]);
  const payload: Snapshot | null = snapshot ? JSON.parse(snapshot.payload) : null;
  const prepared = Boolean(snapshot?.date === date && payload?.status === "published" && payload.items.length);
  const accepted = notification?.status === "sent";
  return {
    ok: phase === "availability" || phase === "prepared" && prepared || phase === "delivered" && prepared && accepted,
    phase, date, checkedAt: now.toISOString(), revision: env.BUILD_REVISION ?? "unversioned",
    checks: { database: "reachable", snapshotDate: snapshot?.date ?? null, prepared, accepted },
  };
}
