# 开源早报 · GitHub Trending 中文版

中文 GitHub Trending 早报，采用 React、TypeScript、Vite、Cloudflare Workers 和 D1，支持每日微信推送。完整产品规划见 [技术方案](./TECHNICAL_DESIGN.md)。

## 正式访问地址

<https://github-trending-cn.491988016.workers.dev/>

2026-12-15 已部署到用户自己的 Cloudflare 正式免费账号，并完成 D1 迁移，不再受临时账号的 60 分钟认领期限限制。演示模式和免费数据源实时预览可用。

定时策略为北京时间 08:45 提前生成、09:00 发送微信早报、09:05 / 09:10 补偿。微信推送需单独配置 `SERVERCHAN_SENDKEY` 才会启用。2026-12-15 已配置模型生产机密并生成首份真实中文快照；首页及不带 `mode` 参数的接口默认读取真实榜单，演示数据仍可显式切换。连续多日运行仍需观察，不能用一次手动测试替代验收。

## 已实现

- 响应式中文首页、项目卡片、原始简介展开和 GitHub 跳转。
- 项目名、中文简介及原始简介搜索；当前全语言榜单内的语言筛选。
- **演示快照**：8 个真实开源项目的人工中文简介；排名、统计和日期为展示示例，不代表真实 Trending 或历史记录。
- **实时预览**：服务端读取免费社区榜单，保持源顺序，展示真实源数据时间；不伪造中文摘要，不在失败时偷偷切换演示数据。
- 本地 D1 快照与日期查询、中文简介缓存、任务租约、失败状态和原子发布。
- 可选的 OpenAI 兼容模型接口：所有项目具备有效中文简介后才发布；不配置模型仍能体验演示快照和实时原文预览。
- 北京时间 08:45 预生成、09:00 微信推送、09:05 / 09:10 补偿，以及受保护的手动同步和通知入口。
- Server酱Turbo 微信早报：合并 Top 5 中文简介和完整榜单链接，按日期去重，结果不确定时停止自动重发。
- P0 阅读版：项目内容置于手机首屏，演示移至页脚独立入口，最新数据不再称为“实时”，历史链接刷新和前进后退均保持日期。
- 每期使用 `/?date=YYYY-MM-DD` 固定链接，微信正文也链接到该期；未知日期报错，不偷偷展示最新数据。
- 短简介和口号式资料也补充 README，通常输出 30–120 字，允许 12 字以上的简短事实描述；资料有限时单独标注，不强制凑满 40 字。
- 公开页面仅展示用户可理解的更新状态；管理员错误详情在受保护的状态接口及管理告警中查看。

## 本地启动

要求 Node.js 22.12+，建议 Node.js 24 LTS。

Cloudflare Vite 插件使用兼容 Wrangler 配置的 1.x 系列；2.x 已切换配置体系，不要单独跨主版本升级插件。

```bash
npm install
npm run dev
```

访问 <http://127.0.0.1:5173>。启动命令会先自动执行本地 D1 迁移；默认真实榜单需要联网，首次没有本地快照时会读取免费数据源。在页脚点击「查看独立演示」（`/?mode=demo`）可查看无需 Cloudflare 账号或模型密钥的示例。首次启动需下载开发依赖，读取免费数据源需能访问 `raw.githubusercontent.com`。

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
- 原始简介为空、英文不足 100 字符或 14 词、中文不足 35 字时，从 GitHub 官方接口读取公开 README 的有限文本，作为中文摘要依据并在页面标明来源。读取最多 32 KiB，模型输入只使用清理后的短摘录，缓存包含提示词版本和资料不足标记。
- README 不可读时：有原始简介则明确记录告警，依据原始事实生成并标为「资料有限」；连原始简介也没有时仍失败，不编造用途或漏掉项目。GitHub 匿名 API 有限额，当前仍未实现自采 GitHub HTML 备用源。
- 历史快照保留当时的内容；新提示词不会自动改写历史。显式的当日编辑刷新可仅重整当天已有快照的摘要，保留当日项目、排名及源时间，失败时保留旧快照，也不自动重发微信。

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

模型供应商需支持 `chat/completions` 及 `response_format: json_object`，返回 `{"summary":"中文简介","limited":false}`；`limited` 明确表示资料是否足以说明用途。示例中的模型名不代表必须使用该供应商，也不保证存在免费额度。只发送公开仓库名、简介和必要的 README 摘录；不会发送本地代码。

单次生成限制为 512 输出 tokens、60 秒请求超时；失败不会发布半成品，由后续补偿任务重试。60 秒是为了覆盖补充 README 后的模型处理耗时，不代表必须等满一分钟。

重启开发服务后手动触发：

```bash
# 将实际令牌放到当前终端的 SYNC_TOKEN 环境变量中，不要把密钥提交到仓库。
curl -X POST http://127.0.0.1:5173/api/admin/sync \
  -H "Authorization: Bearer $SYNC_TOKEN"
```

结果为 `published` 或 `skipped`；同步失败返回非 2xx 状态并记录日志。中文简介按仓库、原文、模型、服务地址和提示词版本缓存。当天成功后再次执行会跳过；生成失败时可重试。原始简介已是符合长度要求的中文时直接复用。

## 接入个人微信早报

1. 在 [Server酱Turbo](https://sct.ftqq.com) 扫码登录，按其指引关注、绑定微信接收通道。这里使用 `SCT` 开头的 Turbo SendKey，不支持 Server酱³ App 的 `sctp` key。
2. 在 Cloudflare 本项目生产环境的「运行时变量和密钥」中，将 SendKey 保存为 **Secret**，名称为 `SERVERCHAN_SENDKEY`。也可在本机运行 `npx wrangler secret put SERVERCHAN_SENDKEY` 后交互录入。不要发到聊天、不要写入代码或日志。
3. 更新已有站点时，先运行 `npx wrangler d1 migrations apply github-trending --remote`，再构建部署，创建 `notification_runs` 通知记录表。
4. 先发送一条测试早报，核对服务商发送记录及手机实际接收情况，再观察次日自动执行。

免费额度、微信通道规则及显示方式以 [服务商官方说明](https://sct.ftqq.com/docs/getting-started/channels/) 为准。当前免费额度每天 5 条，免费微信卡片主要显示标题，正文需点击查看；正常任务合并为一条，不逐项目发送。调度和微信投递都可能延迟，不保证 09:00:00 到达手机。

推送请求使用 `redirect: "error"` 防止携带 SendKey 的请求跳转到其他地址。当前兼容日期早于 2026-12-22，因此配置中必须保留 `fetch_redirect_error` 标志；缺少该标志会在请求发出前报错。此行为已在实际 Cloudflare 运行时验证。

已发布当天中文快照时发送 Top 5；当天尚未准备好时，只发送一次明确的延迟提醒，不用旧榜冒充当天数据。补偿生成成功后再补发一条真实早报。同一天的早报和延迟提醒分别去重。

手动发送使用 `POST /api/admin/notify`，仍须通过原有 `SYNC_TOKEN` 验证；它不是 SendKey。令牌已保存在当前终端环境时可执行：

```bash
curl -X POST https://github-trending-cn.491988016.workers.dev/api/admin/notify \
  -H "Authorization: Bearer $SYNC_TOKEN"
```

未配置 SendKey 时返回 `disabled` 并记录日志，不发送消息。只有服务商返回 JSON `code: 0` 才记为 `sent`，这表示服务商已受理，不代表手机已阅读。可在 D1 查询记录：

```bash
npx wrangler d1 execute github-trending --remote \
  --command "SELECT day, kind, status, attempts, error FROM notification_runs ORDER BY day DESC;"
```

明确被服务商拒绝的请求最多尝试 3 次；网络超时、HTTP 5xx、响应无法确认或发送中断会记为 `unknown`，停止自动重发，避免刷屏。这不是跨服务的“严格恰好一次”保证。遇到 `unknown`，先在 Server酱核对发送记录，再决定是否由管理员重置相应状态；不要直接循环重试。

### 更新状态与管理员告警

- 首页区分今日已更新、更新中、更新延迟、旧榜单、历史快照及原文预览。历史日期不显示今日失败为自身故障；公开 API 不返回内部错误详情。
- 定时生成或推送失败时，发送标题为「管理告警」的独立通知，包含阶段规则和安全的错误摘要。当前个人项目默认复用 `SERVERCHAN_SENDKEY`；可另设 `ADMIN_SERVERCHAN_SENDKEY` 以分开运维和读者通道。对公众开放订阅前应设置独立运维通道。
- 管理告警按天去重、与早报/延迟通知独立计数，正常不发告警；重试受同样的未知结果保护及 3 次上限约束。会占用服务商额度，极端失败重试总量仍可能超过免费日额度。失败信息还会持续记录 Cloudflare 日志，告警失败不能将主任务改报成功。
- 操作员可通过 `GET /api/admin/status` 查看最近 7 天运行及近期通知记录，必须提供 `Authorization: Bearer $SYNC_TOKEN`。`sent` / `accepted` 只代表平台受理，不代表手机送达或阅读。
- P0 迁移 `0003_p0.sql` 增加摘要资料不足缓存标记，并在保留旧通知记录的基础上增加 `admin` 类型。升级时先执行远程迁移，再部署代码。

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
45 0 * * *    北京时间 08:45：预生成并发布中文快照
0 1 * * *     北京时间 09:00：推送当天早报，未准备好则提醒延迟
5 1 * * *     北京时间 09:05：补偿生成及推送
10 1 * * *    北京时间 09:10：补偿生成及推送
```

09:00 是推送触发时间，不保证瞬间送达。快照生成完成即在网站发布，不等到 09:00 才公开。同步任务持有 15 分钟租约，补偿不会与运行中或已成功的任务重复执行；微信发送另有短租约和结果状态记录。正式账号需有四个可用 Cron 配额，部署后查看执行日志验证，不能用本地页面可访问代替线上调度验收。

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
