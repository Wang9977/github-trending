import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isRecord, SITE_URL } from "../shared/data";

type Command = (executable: string, args: string[], capture?: boolean) => Promise<string>;

export function previousVersion(text: string): string {
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed) || !Array.isArray(parsed.versions) || parsed.versions.length !== 1 ||
      !isRecord(parsed.versions[0]) || parsed.versions[0].percentage !== 100 ||
      typeof parsed.versions[0].version_id !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(parsed.versions[0].version_id)) {
    throw new Error("无法确定唯一的线上版本；不自动覆盖灰度部署或未知状态");
  }
  return parsed.versions[0].version_id;
}

export async function verifyBaseline(fetcher: typeof fetch = fetch) {
  const response = await fetcher(new URL("/api/trending", SITE_URL), { signal: AbortSignal.timeout(20_000), cache: "no-store" });
  if (!response.ok) throw new Error(`线上榜单预检失败（HTTP ${response.status}）`);
  const body: unknown = await response.json();
  if (!isRecord(body) || !isRecord(body.snapshot) || !Array.isArray(body.snapshot.items) || !body.snapshot.items.length) {
    throw new Error("线上榜单接口结构异常");
  }
}

export async function verifyRelease(revision: string, assets: string[], fetcher: typeof fetch = fetch) {
  const health = await fetcher(new URL("/api/health", SITE_URL), { signal: AbortSignal.timeout(20_000), cache: "no-store" });
  const report: unknown = await health.json();
  if (!health.ok || !isRecord(report) || report.ok !== true || report.revision !== revision) {
    throw new Error("部署后版本或健康检查未通过，不能将旧版本响应当作新发布成功");
  }
  const html = await fetcher(SITE_URL, { signal: AbortSignal.timeout(20_000), cache: "no-store" });
  if (!html.ok) throw new Error(`部署后首页 HTTP ${html.status}`);
  const content = await html.text();
  if (!assets.length || !assets.every((asset) => content.includes(asset))) throw new Error("部署后首页没有引用本次构建资源");
  for (const asset of assets) {
    const response = await fetcher(new URL(asset, SITE_URL), { signal: AbortSignal.timeout(20_000), cache: "no-store" });
    const type = response.headers.get("Content-Type") ?? "";
    if (!response.ok || !(asset.endsWith(".css") ? type.includes("text/css") : /javascript/.test(type))) {
      throw new Error(`部署后静态资源验证失败：${asset}`);
    }
  }
  await verifyBaseline(fetcher);
}

export async function release(options: {
  revision: string; command: Command; baseline: () => Promise<void>;
  verify: () => Promise<void>; wait?: () => Promise<void>;
}) {
  if (!/^[\w.-]{7,80}$/.test(options.revision)) throw new Error("发布版本标识无效");
  const command = options.command;
  await command("npm", ["test"]);
  await command("npm", ["run", "build"]);
  const previous = previousVersion(await command("npx", ["wrangler", "deployments", "status", "--json"], true));
  try { await options.baseline(); }
  catch (error) { throw new Error(`发布前预检失败，未执行迁移或部署：${error instanceof Error ? error.message : "站点不可连接"}`); }
  await command("npx", ["wrangler", "d1", "migrations", "apply", "github-trending", "--remote", "-y"]);
  const rollback = async (failure: unknown): Promise<never> => {
    try {
      await command("npx", ["wrangler", "rollback", previous, "--yes", "--message", "Verified release failed"]);
      await options.baseline();
    } catch (rollbackError) {
      throw new Error(`发布失败，自动回滚或回滚后验证也失败，请立即人工核对线上版本。${rollbackError instanceof Error ? rollbackError.message : ""}`);
    }
    throw new Error(`新版本发布或冒烟检查失败，代码已回滚到 ${previous}；数据库迁移未撤销。${failure instanceof Error ? failure.message : ""}`);
  };
  try { await command("npx", ["wrangler", "deploy", "--keep-vars", "--var", `BUILD_REVISION:${options.revision}`]); }
  catch (error) { return rollback(error); }
  let failure: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try { await options.verify(); return { revision: options.revision, previousVersion: previous }; }
    catch (error) { failure = error; }
    if (attempt < 2) await (options.wait?.() ?? new Promise((done) => setTimeout(done, 5000)));
  }
  return rollback(failure);
}

const execute: Command = async (executable, args, capture = false) => {
  console.info(`> ${executable} ${args.join(" ")}`);
  const result = spawnSync(executable, args, {
    encoding: "utf8", stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
    timeout: 900_000, env: { ...process.env, CI: "true" },
  });
  if (result.error || result.status !== 0) throw new Error(`${executable} 执行失败（${result.status ?? result.error?.message}）`);
  return result.stdout ?? "";
};

async function main() {
  if ((await execute("git", ["status", "--porcelain"], true)).trim()) throw new Error("请先提交当前改动，再以可追溯的提交版本发布");
  const revision = (await execute("git", ["rev-parse", "HEAD"], true)).trim();
  if (process.env.GITHUB_SHA && process.env.GITHUB_SHA !== revision) throw new Error("检出版本与 GitHub 运行版本不一致");
  const result = await release({
    revision, command: execute, baseline: verifyBaseline,
    verify: async () => {
      const html = await readFile(new URL("../dist/client/index.html", import.meta.url), "utf8");
      const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)].map((match) => match[1]);
      await verifyRelease(revision, assets);
    },
  });
  console.info(JSON.stringify({ event: "release_verified", ...result }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : "发布失败"); process.exitCode = 1; });
}
