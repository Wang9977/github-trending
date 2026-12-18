import assert from "node:assert/strict";
import test from "node:test";
import { demoSnapshot } from "../shared/demo";
import { emptyLibrary, mergeLibrary, parseLibrary } from "../shared/library";
import type { ReaderLibrary } from "../shared/library";

const demo = demoSnapshot();
assert.ok(demo);
const saved: ReaderLibrary = {
  version: 1, saved: [{ project: demo.items[0], date: demo.date, savedAt: "2026-12-18T01:00:00Z" }],
  interests: ["ai"], feedback: { "microsoft/vscode": "useful" },
};

test("reader backup round-trips without credentials or arbitrary extra properties", () => {
  const parsed = parseLibrary(JSON.stringify({ ...saved, secret: "not-a-real-secret" }));
  assert.equal(parsed.saved[0].project.name, "microsoft/vscode");
  assert.deepEqual(parsed.interests, ["ai"]);
  assert.equal(parsed.feedback["microsoft/vscode"], "useful");
  assert.ok(!JSON.stringify(parsed).includes("secret"));
});

test("import rejects unsafe URLs, unsupported versions, malformed data and excessive sizes", () => {
  assert.throws(() => parseLibrary("not-json"), /JSON/);
  assert.throws(() => parseLibrary(JSON.stringify({ ...saved, version: 2 })), /版本/);
  const broken = structuredClone(saved);
  broken.saved[0].project.url = "javascript:alert(1)";
  assert.throws(() => parseLibrary(JSON.stringify(broken)), /无效项目/);
  assert.throws(() => parseLibrary(JSON.stringify({ ...saved, interests: ["invalid"] })), /内容无效/);
  assert.throws(() => parseLibrary(JSON.stringify({ ...saved, feedback: { "__proto__": "useful", "bad": "incorrect" } })), /反馈内容无效/);
  assert.throws(() => parseLibrary("x".repeat(1_000_001)), /1 MB/);
  assert.throws(() => parseLibrary(JSON.stringify({ ...saved, saved: [...saved.saved, ...saved.saved] })), /重复收藏/);
});

test("cross-device import merges newer copies and preferences without dropping unrelated saved projects", () => {
  const incoming = structuredClone(saved);
  incoming.saved[0].savedAt = "2026-12-19T01:00:00Z";
  incoming.saved[0].project.summary = "这是来自较新备份中的中文项目简介。";
  incoming.interests = ["devtools"];
  const current = structuredClone(saved);
  current.saved.push({ project: demo.items[1], date: demo.date, savedAt: "2026-12-18T01:00:00Z" });
  const merged = mergeLibrary(current, incoming);
  assert.equal(merged.saved.length, 2);
  assert.equal(merged.saved[0].project.summary, incoming.saved[0].project.summary);
  assert.deepEqual(merged.interests.sort(), ["ai", "devtools"]);
  assert.equal(mergeLibrary(emptyLibrary(), incoming).saved.length, 1);
});
