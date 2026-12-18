import type { Snapshot } from "../shared/types";
import { shiftDate } from "../shared/discovery";

export async function readHistory(db: D1Database, end: string, days = 7): Promise<Snapshot[]> {
  const rows = await db.prepare("SELECT payload FROM snapshots WHERE date >= ? AND date <= ? ORDER BY date DESC")
    .bind(shiftDate(end, -(days - 1)), end).all<{ payload: string }>();
  return rows.results.map((row) => JSON.parse(row.payload));
}
