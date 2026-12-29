# 版本记录 / Changelog

仅用于仓库维护，不纳入网站页面或静态构建产物。

Repository maintenance only; not included in website navigation or build output.

## 提交明细 / Commit history

以下区域按 `main` 的 Git 历史自动更新；保留提交标题原文，不翻译。

Generated from the Git history of `main`. Commit subjects are kept in their original language.

<!-- BEGIN GENERATED COMMIT HISTORY -->

- 2026-12-29 · `df8d89e14d82` · feat: enrich daily WeChat rankings briefings
- 2026-12-28 · `0a7ab767d057` · feat: send full rankings in WeChat briefings
- 2026-12-24 · `2484c4dcac2c` · feat: simplify rankings and surface sent briefings
- 2026-12-23 · `b1116a44be57` · feat: automate changelog updates and harden operations
- 2026-12-23 · `31224db98217` · feat: add Chinese and English website switching
- 2026-12-22 · `3fc380c2b3db` · feat: filter Trending by AI Agent projects
- 2026-12-21 · `c2bf602fd78c` · feat: monitor daily briefing deadlines
- 2026-12-20 · `f9b2f005e961` · feat: cap model usage and verify production recovery
- 2026-12-19 · `002bf6094576` · feat: archive delivered digests and verify production operations
- 2026-12-18 · `292ea11f1746` · feat: add discovery, personal library and interest feeds
- 2026-12-18 · `8bdb484dd301` · feat: deliver P0 reading experience and operational visibility
- 2026-12-17 · `6ba202abffbc` · fix: use README evidence when repository descriptions are empty
- 2026-12-16 · `6f561f547d06` · fix: enable Workers redirect error compatibility
- 2026-12-16 · `f6df37ebe43b` · feat: add daily WeChat digest notifications
- 2026-12-15 · `1ec21476f580` · feat: show published Chinese trends by default
- 2026-12-15 · `80c6382c9f9c` · chore: configure production Cloudflare deployment
- 2026-12-14 · `a20d7fb6f4c8` · docs: clarify temporary Cloudflare deployment limits
- 2026-12-14 · `2e69824931fd` · feat: add Chinese GitHub Trending demo
- 2026-12-13 · `9d70161a2426` · docs: add Chinese GitHub Trending technical design

<!-- END GENERATED COMMIT HISTORY -->

## 版本摘要 / Release highlights

## 2026-12-29

- 微信全榜早报增加今日变化、Agent 工程速读，以及每个项目的语言和本期新增 Star。 / Full-ranking WeChat briefings now include daily changes, Agent engineering use cases, and per-project language and star growth when available.

## 2026-12-28

- Server 酱早报改为按原始排名推送完整榜单，每个项目附中文简介和 GitHub 链接；历史推送档案保持不变。 / ServerChan briefings now include the full rankings in original order, with a Chinese summary and GitHub link per project. Sent archives are unchanged.

## 2026-12-24

- 简化榜单首屏：保留搜索和视图切换，将用途、语言、历史日期和刷新集中到可折叠的筛选面板；兴趣、RSS 和备份移到榜单下方。 / Simplified the rankings layout by grouping filters in a collapsible panel and moving interests, RSS, and backups below the rankings.
- 同一天有已受理的推送档案时，榜单标题旁提供微信早报原文入口，区分网页精选和实际发送版本。 / Added a direct link to the same date’s accepted WeChat briefing, separate from website highlights.

## 2026-12-23

- 网站支持简体中文和英文界面切换，在当前浏览器保留偏好；英文界面优先显示 GitHub 仓库原文，推送档案保留实际发送内容。 / Added a persistent Chinese/English interface switch. English mode prefers original GitHub descriptions, and archived messages remain unchanged.

## 2026-12-22 · `3fc380c`

- 新增 AI Agent 项目筛选和 RSS，保留原榜排名。 / Added an AI Agent filter and RSS feed without changing original ranks.

## 2026-12-21 · `c2bf602`

- 巡检区分准时、迟到与未完成，记录榜单首次发布时间。 / Added deadline-aware monitoring and first-publication tracking.

## 2026-12-20 · `f9b2f00`

- 上线推送档案、独立巡检、模型请求预算、D1 备份恢复和验证发布流程。 / Released notification archives, independent monitoring, model request limits, D1 backup and restore, and verified releases.

## 2026-12-18 · `8bdb484` / `292ea11`

- 优化移动端阅读、固定日期链接和摘要来源；新增精选、收藏、兴趣 RSS 与近 7 日周报。 / Improved mobile reading, permalinks, and source attribution; added highlights, bookmarks, interest feeds, and a seven-day roundup.

## 2026-12-15 至 12-17 / December 15–17, 2026

- 正式部署中文榜单，接入每日微信早报，并增加 README 资料补充与推送去重。 / Launched the Chinese edition, daily WeChat briefings, README enrichment, and notification deduplication.
