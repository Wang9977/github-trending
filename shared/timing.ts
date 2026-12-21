export const DEADLINE = { prepared: "08:55", delivered: "09:10" } as const;
export const INSPECTION_TIME = { prepared: "08:55", delivered: "09:20" } as const;
export type TimedPhase = keyof typeof DEADLINE;

export function beijingTime(date: string, time: string): Date {
  return new Date(`${date}T${time}:00+08:00`);
}

export function assessTiming(date: string, phase: TimedPhase, completed: boolean, recordedAt: string | null, now: Date) {
  const deadline = beijingTime(date, DEADLINE[phase]);
  const timestamp = recordedAt === null ? NaN : Date.parse(recordedAt);
  const status = completed
    ? !Number.isFinite(timestamp) ? "unknown" : timestamp <= deadline.getTime() ? "on_time" : "late"
    : now < deadline ? "pending" : "missing";
  return { status, deadlineAt: deadline.toISOString(), recordedAt };
}
