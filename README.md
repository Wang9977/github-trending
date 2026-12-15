# 开源早报 · GitHub Trending 中文版

一个可本地运行的中文榜单 Demo，采用 React、TypeScript、Vite、Cloudflare Workers 和 D1。完整产品规划见 [技术方案](./TECHNICAL_DESIGN.md)。

## 正式访问地址

<https://github-trending-cn.491988016.workers.dev/>

2026-12-15 已部署到用户自己的 Cloudflare 正式免费账号，并完成 D1 迁移，不再受临时账号的 60 分钟认领期限限制。演示模式和免费数据源实时预览可用。

北京时间 09:00、09:05、09:10 三个定时触发器已部署。2026-12-15 已配置生产机密，并通过远程定时事件测试生成、发布首份包含 13 个项目的真实中文快照。首页及不带 `mode` 参数的接口默认读取真实榜单，演示数据仍可显式切换。实际每日触发及连续多日运行仍需后续观察，不能用一次手动测试替代验收。

## 已实现

- 响应式中文首页、项目卡片、原始简介展开和 GitHub 跳转。
- 项目名、中文简介及原始简介搜索；当前全语言榜单内的语言筛选。
- **演示快照**：8 个真实开源项目的人工中文简介；排名、统计和日期为展示示例，不代表真实 Trending 或历史记录。
- **实时预览**：服务端读取免费社区榜单，保持源顺序，展示真实源数据时间；不伪造中文摘要，不在失败时偷偷切换演示数据。
- 本地 D1 快照与日期查询、中文简介缓存、任务租约、失败状态和原子发布。
- 可选的 OpenAI 兼容模型接口：所有项目具备有效中文简介后才发布；不配置模型仍能体验演示快照和实时原文预览。
- 北京时间 09:00 主任务、09:05 / 09:10 补偿入口，及受保护的手动同步入口。

## 本地启动

要求 Node.js 22.12+，建议 Node.js 24 LTS。

Cloudflare Vite 插件使用兼容 Wrangler 配置的 1.x 系列；2.x 已切换配置体系，不要单独跨主版本升级插件。

```bash
npm install
npm run dev
```

访问 <http://127.0.0.1:5173>。启动命令会先自动执行本地 D1 迁移；默认实时模式需要联网，首次没有本地快照时会读取免费数据源。点击「演示快照」即可查看无需 Cloudflare 账号或模型密钥的示例。首次启动需下载开发依赖，实时预览需能访问 `raw.githubusercontent.com`。

```bash
npm run typecheck
npm test
npm run build
npm run preview
```

`preview` 用于本地预览构建产物，不会替你部署到公网。

## 数据来源与限制

实时预览使用 [isboyjc/github-trending-api](https://github.com/isboyjc/github-trending-api) 提供的公开 JSON：

```text
https://raw.githubusercontent.com/isboyjc/github-trending-api/main/data/daily/all.json
```

- 无需第三方 API Key，但不保证长期免费或持续可用。
- `pubDate` 是源时间，`fetchedAt` 是本站读取时间，`publishedAt` 是中文快照发布时间，三者不可混淆。
- 该源计划每 6 小时更新；09:00 读取可能得到上一轮数据。不承诺与 GitHub 此刻榜单完全相同。
- 最新预览返回完整上游列表，不假定固定 25 项；空榜单、重复仓库、非法链接和异常数值会明确报错。
- 原始数值缺失显示「未提供」，不会伪造为 0；总新增 Star 缺项时标注「部分缺失」。
- 首次没有已发布快照时，实时模式只读预览免费数据源，不调用模型、不写入历史。已有已发布快照后，实时模式展示最近成功快照及同步状态。
- 源数据超过 12 小时会提示；同步发布还要求源日期为北京时间当天。不满足时保留旧快照。
- 搜索和语言筛选仅作用于当前榜单，不代表某个语言的专属榜单。
- 当前 Demo 没有自采 GitHub HTML 的备用实现，也没有 README 补充；原始简介为空时，生成任务会明确失败，不编造项目用途。

## 可选：生成并保存中文快照

复制示例配置：

```bash
cp .dev.vars.example .dev.vars
```

在 `.dev.vars` 中填写：

| 配置 | 说明 |
|---|---|
| `AI_BASE_URL` | OpenAI 兼容服务的 HTTPS 基础地址，如 `https://api.openai.com/v1` |
| `AI_MODEL` | 供应商支持的模型名称 |
| `AI_API_KEY` | 仅服务端使用的真实密钥 |
| `SYNC_TOKEN` | 至少 24 字符的随机运维令牌 |

模型供应商需支持 `chat/completions` 及 `response_format: json_object`。示例中的模型名不代表必须使用该供应商，也不保证存在免费额度。只发送公开仓库名和原始简介；不会发送本地代码。

重启开发服务后手动触发：

```bash
# 将实际令牌放到当前终端的 SYNC_TOKEN 环境变量中，不要把密钥提交到仓库。
curl -X POST http://127.0.0.1:5173/api/admin/sync \
  -H "Authorization: Bearer $SYNC_TOKEN"
```

结果为 `published` 或 `skipped`；同步失败返回非 2xx 状态并记录日志。中文简介按仓库、原文、模型、服务地址和提示词版本缓存。当天成功后再次执行会跳过；生成失败时可重试。原始简介已是符合长度要求的中文时直接复用。

## 部署到 Cloudflare

**运行本地 Demo 不会自动部署到公网，定时任务也不会因为打开网页而运行**。正式部署需要你自己的账号、D1 数据库和模型配置：

当前 [wrangler.jsonc](./wrangler.jsonc) 已绑定本项目的正式账号和 D1 数据库，同一账号后续更新不必重复创建数据库。若部署到其他账号，须先替换 `account_id`，再创建并绑定该账号中的数据库。

1. `npx wrangler login`
2. `npx wrangler d1 create github-trending`
3. 把返回的数据库 UUID 填入 [wrangler.jsonc](./wrangler.jsonc) 的 `database_id`；已有本项目数据库时复用现有绑定。
4. `npx wrangler d1 migrations apply github-trending --remote`
5. 使用 `npx wrangler secret put AI_API_KEY` 和 `npx wrangler secret put SYNC_TOKEN` 设置密钥；同样设置 `AI_BASE_URL`、`AI_MODEL`，或将这两个非敏感值放入 Worker `vars`。
6. `npm run deploy`

Cron 使用 UTC：

```text
0 1 * * *     北京时间 09:00
5 1 * * *     北京时间 09:05
10 1 * * *    北京时间 09:10
```

09:00 是触发时间，不保证瞬间刷新。一次正在执行的任务持有 15 分钟租约；补偿任务不会和它重复执行。若它失败、且下次补偿尚未开始，可再次执行。较长任务应根据实际运行时间调整调度和资源上限。部署后需查看任务日志验证，不能用本地页面可访问代替线上调度验收。

### 临时公网预览

尚未登录 Cloudflare 时，Wrangler 支持 `deploy --temporary`，可先发布临时 Demo：

- 必须在创建后 **60 分钟内完成账号认领**，否则账号、站点及数据库会过期删除。认领链接相当于所有权凭证，只能私下交付，不能提交到仓库。
- 本次实测临时账号的 Cron 配额为 **0**，因此临时预览不启用每日 09:00 定时更新。正式账号仍需核实配额、配置模型并验证调度。
- 临时部署使用独立配置，省略本地全零数据库 ID，由 Wrangler 创建远程 D1，并在同一临时账号执行数据库迁移；不覆盖仓库中的正式定时配置。
- 临时预览包含演示快照和真实数据源只读预览。未配置模型密钥时，不生成或发布真实榜单的中文摘要。
- 账号认领后仍需 `wrangler login`，才能使用正式账号继续维护部署；临时发布不代表已完成长期生产部署。

## Demo 与生产版本的边界

- 模型摘要需要真实接口及费用预算；测试仅使用固定响应，不消耗真实模型额度。
- 目前只做结构与中文长度校验，不能自动证明摘要中每个事实都正确，正式上线还需抽样核对。
- 每天一份全语言日榜的 JSON 作为不可变快照存储，替代方案中的独立 `snapshot_items` 表，简化 Demo；升级多榜单时再拆表。
- 尚未实现自采备用源、邮件/Webhook 告警、独立后台、生产缓存优化及连续三天的调度验收。
- 当前默认进入真实榜单模式，优先展示最近成功发布的中文快照；没有快照时明确标注为原文预览。演示模式保留独立入口，切换模式不会自动调用模型，也不会把演示统计混入真实数据。
- 密钥只能放在 `.dev.vars` 或 Cloudflare Secrets 中。该本地文件、依赖目录和数据库状态均已加入 Git 忽略。
