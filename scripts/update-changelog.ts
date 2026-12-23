import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const start = "<!-- BEGIN GENERATED COMMIT HISTORY -->";
const end = "<!-- END GENERATED COMMIT HISTORY -->";

function escapeSubject(subject: string) {
  return subject.replace(/[\\`*_[\]~|#@<>!&]/g, (character) => `&#${character.charCodeAt(0)};`);
}

export function updateChangelog(document: string, log: string): string {
  const first = document.indexOf(start);
  const last = document.indexOf(end);
  if (first < 0 || last < first || document.lastIndexOf(start) !== first || document.lastIndexOf(end) !== last) {
    throw new Error("CHANGELOG.md must contain exactly one ordered pair of commit history markers");
  }
  const entries = log ? log.split("\0") : [];
  if (entries.length && entries.pop() !== "") throw new Error("Invalid Git log terminator");
  if (entries.length % 4 !== 0) throw new Error("Invalid Git log record");
  const lines: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < entries.length; i += 4) {
    const [sha, date, subject, generated] = entries.slice(i, i + 4);
    if (!/^[0-9a-f]{40,64}$/.test(sha) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Invalid Git commit metadata");
    if (generated.trim() === "yes" || seen.has(sha)) continue;
    seen.add(sha);
    lines.push(`- ${date} · \`${sha.slice(0, 12)}\` · ${escapeSubject(subject || "(no subject)")}`);
  }
  const before = document.slice(0, first + start.length);
  return `${before}\n\n${lines.join("\n")}\n\n${document.slice(last)}`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
    const log = execFileSync("git", ["log", "-z", "--topo-order",
      "--format=%H%x00%cs%x00%s%x00%(trailers:key=Changelog-Generated,valueonly)", "HEAD"],
    { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    const file = resolve(root, "CHANGELOG.md");
    const current = readFileSync(file, "utf8");
    const updated = updateChangelog(current, log);
    if (current !== updated) writeFileSync(file, updated);
    console.log(current === updated ? "Changelog is up to date" : "Updated the generated commit history in CHANGELOG.md");
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Could not update the changelog");
    process.exitCode = 1;
  }
}
