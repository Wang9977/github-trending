import assert from "node:assert/strict";
import { getPlatformProxy } from "wrangler";
import { sendDailyNotification } from "../worker/notifications";
import type { Env } from "../worker/service";

const directory = process.argv[2];
if (!directory) throw new Error("Missing isolated restore directory");

const platform = await getPlatformProxy<Env>({ persist: { path: `${directory}/v3` } });
try {
  const db = platform.env.DB;
  const snapshot = await db.prepare("SELECT date FROM snapshots ORDER BY date DESC LIMIT 1").first<{ date: string }>();
  const sent = await db.prepare("SELECT day, attempts FROM notification_runs WHERE kind = 'digest' AND status = 'sent' ORDER BY day DESC LIMIT 1")
    .first<{ day: string; attempts: number }>();
  assert.ok(snapshot && sent, "Restore must contain a published snapshot and an accepted digest");
  assert.ok(await db.prepare("SELECT 1 FROM snapshots WHERE date = ?").bind(sent.day).first(), "Accepted digest must have its snapshot");
  let outbound = 0;
  const result = await sendDailyNotification({ DB: db, SERVERCHAN_SENDKEY: "SCT-restore-drill-only" },
    new Date(`${sent.day}T09:00:00+08:00`), async () => {
      outbound++;
      throw new Error("Outbound requests are forbidden in a restore drill");
    });
  assert.equal(result.status, "skipped");
  assert.equal(outbound, 0);
  const restored = await db.prepare("SELECT attempts FROM notification_runs WHERE day = ? AND kind = 'digest'")
    .bind(sent.day).first<{ attempts: number }>();
  assert.equal(restored?.attempts, sent.attempts);
  console.log(JSON.stringify({ latestSnapshot: snapshot.date, restoredDigest: sent.day, duplicate: result.status, outbound }));
} finally {
  await platform.dispose();
}
