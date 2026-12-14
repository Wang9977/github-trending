import type { Repository, Snapshot } from "./types";

// Editorial examples, not a captured Trending ranking or historical statistics.
const examples: Omit<Repository, "rank" | "url" | "summaryKind">[] = [
  {
    name: "microsoft/vscode",
    description: "Visual Studio Code",
    summary: "微软开源的代码编辑器，将代码编辑、调试、终端和版本控制整合在同一个工作区。通过丰富的扩展生态，你可以按需搭建适合不同编程语言的开发环境。",
    language: "TypeScript", stars: 180000, forks: 35000, addedStars: 328, category: "开发工具",
  },
  {
    name: "vercel/next.js",
    description: "The React Framework for the Web.",
    summary: "基于 React 的全栈 Web 框架，提供文件路由、服务端渲染和静态生成等能力。它将常见的网站工程配置整合起来，适合构建从内容站点到交互式应用的多种项目。",
    language: "JavaScript", stars: 135000, forks: 29000, addedStars: 256, category: "Web 框架",
  },
  {
    name: "ollama/ollama",
    description: "Get up and running with large language models.",
    summary: "帮助你在本地运行和管理大语言模型的开源工具，提供命令行交互和应用调用接口。适合希望在自己的设备上体验模型，或为本地应用接入语言模型能力的开发者。",
    language: "Go", stars: 150000, forks: 13000, addedStars: 642, category: "人工智能",
  },
  {
    name: "astral-sh/uv",
    description: "An extremely fast Python package and project manager, written in Rust.",
    summary: "使用 Rust 编写的 Python 包与项目管理工具，将依赖安装、虚拟环境和项目工作流整合到一起。适合希望简化 Python 工具链，并保持项目依赖管理一致的开发者。",
    language: "Rust", stars: 65000, forks: 1900, addedStars: 487, category: "效率工具",
  },
  {
    name: "supabase/supabase",
    description: "The Postgres development platform.",
    summary: "以 PostgreSQL 为基础的开源应用开发平台，提供数据库、身份认证、对象存储和实时数据等能力。开发者可以使用托管服务，也可以根据自身需求研究自托管部署。",
    language: "TypeScript", stars: 90000, forks: 9000, addedStars: 214, category: "后端服务",
  },
  {
    name: "openai/openai-cookbook",
    description: "Examples and guides for using the OpenAI API.",
    summary: "汇集 OpenAI API 使用示例和实践指南的开源资料库，覆盖模型调用、结构化输出与检索等主题。适合通过可阅读的代码示例学习如何将模型能力接入自己的应用。",
    language: "Python", stars: 70000, forks: 11000, addedStars: 173, category: "学习资源",
  },
  {
    name: "excalidraw/excalidraw",
    description: "Virtual whiteboard for sketching hand-drawn like diagrams.",
    summary: "具有手绘风格的开源虚拟白板，可以用来绘制流程图、架构草图和想法示意图。界面强调直接、轻量的绘图体验，适合在讨论方案时快速把抽象概念可视化。",
    language: "TypeScript", stars: 100000, forks: 10000, addedStars: 192, category: "创意工具",
  },
  {
    name: "fastapi/fastapi",
    description: "FastAPI framework, high performance, easy to learn, fast to code, ready for production.",
    summary: "基于 Python 类型提示构建 API 的现代 Web 框架，支持请求数据校验与自动生成接口文档。适合希望以清晰的类型定义开发后端接口，并减少重复样板代码的项目。",
    language: "Python", stars: 85000, forks: 7500, addedStars: 165, category: "Web 框架",
  },
];

export const DEMO_DATES = ["2026-12-14", "2026-12-13"];

export function demoSnapshot(date = DEMO_DATES[0]): Snapshot | null {
  if (!DEMO_DATES.includes(date)) return null;
  const entries = date === DEMO_DATES[0] ? examples : [...examples].reverse();
  return {
    date,
    sourceUpdatedAt: `${date}T01:00:00.000Z`,
    fetchedAt: null,
    publishedAt: null,
    source: "demo",
    status: "sample",
    items: entries.map((item, index) => ({
      ...item, rank: index + 1, url: `https://github.com/${item.name}`, summaryKind: "editorial",
    })),
  };
}
