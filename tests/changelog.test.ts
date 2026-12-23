import assert from "node:assert/strict";
import test from "node:test";
import { updateChangelog } from "../scripts/update-changelog";

const start = "<!-- BEGIN GENERATED COMMIT HISTORY -->";
const end = "<!-- END GENERATED COMMIT HISTORY -->";
const document = `# 变更记录\n${start}\n- stale entry\n${end}\n## Release highlights\nKeep the bilingual summary.\n`;
const record = (id: string, subject: string, trailer = "") =>
  `${id.repeat(40)}\0${"2026-12-23"}\0${subject}\0${trailer}\0`;

test("lists commits once in history order, preserves release highlights, and is idempotent", () => {
  const log = record("a", "Merge feature: 开源早报") + record("b", "docs: update generated commit history", "yes\n") +
    record("c", "feat: <tag> `foo` [bar] @team") + record("c", "duplicate") + record("d", "docs: update generated commit history");
  const result = updateChangelog(document, log);
  assert.match(result, /2026-12-23 · `aaaaaaaaaaaa` · Merge feature: 开源早报/);
  assert.match(result, /2026-12-23 · `cccccccccccc` · feat: &#60;tag&#62; &#96;foo&#96; &#91;bar&#93; &#64;team/);
  assert.match(result, /2026-12-23 · `dddddddddddd` · docs: update generated commit history/);
  assert.doesNotMatch(result, /bbbbbbbbbbbb|stale entry|duplicate/);
  assert.ok(result.indexOf("aaaaaaaaaaaa") < result.indexOf("cccccccccccc"));
  assert.ok(result.endsWith("## Release highlights\nKeep the bilingual summary.\n"));
  assert.equal(updateChangelog(result, log), result);
});

test("refuses ambiguous markers and incomplete log records", () => {
  for (const invalid of ["# No markers", `${end}\n${start}`, `${document}${end}`]) {
    assert.throws(() => updateChangelog(invalid, ""), /markers/);
  }
  assert.throws(() => updateChangelog(document, record("a", "subject", "yes").slice(0, -1)), /terminator/);
  assert.throws(() => updateChangelog(document, "abc\0"), /record/);
});
