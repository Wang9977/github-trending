import { AppError, validDate } from "./data";
import type { Repository, Snapshot, WeeklyResponse } from "./types";

const generalTopics = [
  { id: "ai", label: "AI 与智能体", pattern: /\b(?:ai|llm|rag|agents?|codex|claude|gemini|model context|large language models?|gpt)\b|人工智能|大语言模型|大模型|智能体|编码代理|机器学习/i },
  { id: "devtools", label: "开发效率", pattern: /\b(?:ide|editor|developer tools?|coding|debugger|package manager|cli|workflow)\b|编辑器|开发工具|调试|命令行|工作流|开发环境|依赖管理/i },
  { id: "web", label: "前端与设计", pattern: /\b(?:react|vue|css|frontend|front-end|whiteboard|design tool|web components?)\b|前端|白板|设计工具|界面组件|网页应用/i },
  { id: "backend", label: "后端与数据", pattern: /\b(?:database|sql|web framework|backend|server|storage|retrieval)\b|数据库|后端|检索|存储|服务端|Web 框架/i },
  { id: "learning", label: "学习资源", pattern: /\b(?:course|tutorial|cookbook|lessons|learning resource|best practices?)\b|课程|教程|学习资源|示例代码|实践指南|最佳实践/i },
  { id: "security", label: "安全工具", pattern: /\b(?:security|vulnerabilit|pentest|red.team|scanner)\w*\b|安全扫描|漏洞|红队|渗透测试/i },
  { id: "other", label: "其他项目", pattern: /$^/ },
] as const;
const agentTopic = {
  id: "ai-agent",
  label: "AI Agent 项目",
  pattern: /\b(?:(?:ai|llm|coding) agents?|agentic (?:ai|rag|workflows?|systems?|frameworks?)|multi[-\s]agent (?:orchestration|frameworks?|systems?|workflows?)|agent (?:orchestration|runtimes?|frameworks?|harness(?:es)?|memory|evaluations?|observability)|model context protocol|mcp (?:servers?|clients?|tooling|tools?|sdk))\b|智能体(?:编排|运行时|框架|记忆|评测|可观测性|工作流)|(?:多智能体|编码代理)|面向(?:\s*AI\s*)?智能体的(?:工具|平台)|(?:^|[^a-z0-9])MCP\s*(?:服务端|服务器|客户端|工具|协议)/i,
} as const;
export const TOPICS = [generalTopics[0], agentTopic, ...generalTopics.slice(1)];
export type TopicId = typeof TOPICS[number]["id"];

export function isTopic(value: string): value is TopicId {
  return TOPICS.some((topic) => topic.id === value);
}

function generalTopicsFor(item: Repository): TopicId[] {
  const text = `${item.name} ${item.description} ${item.summary ?? ""}`;
  const matches = generalTopics.filter((topic) => topic.id !== "other" && topic.pattern.test(text)).map((topic) => topic.id);
  return matches.length ? matches : ["other"];
}

export function topicsFor(item: Repository): TopicId[] {
  const general = generalTopicsFor(item);
  const evidence = `${item.description}\n${item.summary ?? ""}`;
  return agentTopic.pattern.test(evidence) ? [...general.filter((id) => id !== "other"), agentTopic.id] : general;
}

export function shiftDate(date: string, days: number): string {
  if (!validDate(date)) throw new AppError("日期格式无效", 400);
  return new Date(new Date(`${date}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

export function decorateSnapshot(snapshot: Snapshot, history: Snapshot[]): Snapshot {
  const preceding = history.filter((entry) => entry.source === "community" && entry.status === "published" &&
    entry.date < snapshot.date && entry.date >= shiftDate(snapshot.date, -7));
  const byDate = new Map(preceding.map((entry) => [entry.date, entry]));
  return {
    ...snapshot,
    items: snapshot.items.map((item) => {
      const key = item.name.toLowerCase();
      let consecutiveDays = 1;
      for (let offset = 1; offset <= 7; offset++) {
        const previous = byDate.get(shiftDate(snapshot.date, -offset));
        if (!previous?.items.some((project) => project.name.toLowerCase() === key)) break;
        consecutiveDays++;
      }
      return {
        ...item,
        topics: topicsFor(item),
        discovery: snapshot.source !== "community" || snapshot.status !== "published" ? undefined : {
          isNew: preceding.length > 0 && !preceding.some((entry) => entry.items.some((project) => project.name.toLowerCase() === key)),
          observedEditions: byDate.size,
          consecutiveDays,
        },
      };
    }),
  };
}

export function discoveryLabel(item: Repository): string | null {
  const info = item.discovery;
  if (!info) return null;
  if (info.isNew) return `本站近${info.observedEditions}期新收录`;
  if (info.consecutiveDays > 1) return `连续${info.consecutiveDays >= 8 ? "至少" : ""}${info.consecutiveDays}天上榜`;
  return null;
}

export function selectHighlights(items: Repository[], limit = 3): Repository[] {
  const score = (item: Repository) => (item.summaryLimited ? -1000 : 0) +
    (item.discovery?.isNew ? 100 : 0) - item.rank;
  const candidates = items.filter((item) => item.summary).sort((a, b) => score(b) - score(a));
  const selected: Repository[] = [];
  const usedTopics = new Set<string>();
  while (selected.length < limit && candidates.length) {
    const diverse = candidates.findIndex((item) => !item.summaryLimited &&
      generalTopicsFor(item).some((topic) => !usedTopics.has(topic)));
    const index = selected.length && diverse >= 0 ? diverse : 0;
    const [item] = candidates.splice(index, 1);
    selected.push(item);
    generalTopicsFor(item).forEach((topic) => usedTopics.add(topic));
  }
  return selected;
}

export function weeklyReport(snapshots: Snapshot[], end: string): WeeklyResponse {
  const from = shiftDate(end, -6);
  const available = snapshots.filter((entry) => entry.source === "community" && entry.status === "published" &&
    entry.date >= from && entry.date <= end).sort((a, b) => a.date.localeCompare(b.date));
  const items = new Map<string, WeeklyResponse["items"][number]>();
  for (const snapshot of available) {
    for (const item of snapshot.items) {
      const key = item.name.toLowerCase();
      const previous = items.get(key);
      items.set(key, {
        project: { ...item, topics: topicsFor(item) },
        firstDate: previous?.firstDate ?? snapshot.date,
        lastDate: snapshot.date,
        appearances: (previous?.appearances ?? 0) + 1,
        bestRank: Math.min(previous?.bestRank ?? item.rank, item.rank),
      });
    }
  }
  return {
    from, to: end, availableDays: new Set(available.map((entry) => entry.date)).size,
    items: [...items.values()].sort((a, b) => b.appearances - a.appearances ||
      b.lastDate.localeCompare(a.lastDate) || a.bestRank - b.bestRank || a.project.name.localeCompare(b.project.name)),
  };
}
