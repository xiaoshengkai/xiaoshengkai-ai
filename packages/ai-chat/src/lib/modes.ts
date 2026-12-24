export type ChatMode = "chat" | "plan" | "build";

// 写/执行工具（文件写/exec/知识库写/笔记改·导出）
export const WRITE_TOOLS = new Set([
  "exec",
  "writeFile",
  "appendFile",
  "replaceInFile",
  "createDirectory",
  "deleteFile",
  "moveFile",
  "addKnowledge",
  "updateKnowledge",
  "deleteKnowledge",
  "restoreKnowledgeById",
  "updateXiaohongshuNote",
  "exportXiaohongshuNote",
]);

// 生成/转换工具（产出成品或启动任务：图片/图表/音乐/笔记/文档转换/视频）
export const GENERATE_TOOLS = new Set([
  "generateImage",
  "generateImageFromImage",
  "generateMusic",
  "generateDiagram",
  "generateXiaohongshuNote",
  "generateHTMLPreview",
  "renderVideo",
  "convertDocument",
  "convertDocumentBatch",
]);

// 已知副作用工具：build 逐项审批，plan 禁止（chat 仍保留图片等生成能力）
export const SIDE_EFFECT_TOOLS = new Set([...WRITE_TOOLS, ...GENERATE_TOOLS]);

// plan 模式只读白名单（本地 MCP 工具）：未知工具默认不放行，防止漏判
export const READ_TOOLS = new Set([
  "readFile",
  "readDirectory",
  "getFileInfo",
  "searchFiles",
  "searchKnowledge",
  "searchWeb",
  "scrapeWebPage",
  "mapWebsite",
  "crawlWebsite",
  "parseDocument",
  "loadSkill",
  "yapiApi",
]);

// chat 模式额外剥离：整个小红书笔记能力 + skill（0 副作用之外也不给）
export const CHAT_DENY = new Set([
  "loadSkill",
  "generateXiaohongshuNote",
  "checkXiaohongshuNoteProgress",
]);

// 联网工具（由「联网搜索」开关控制）
export const WEB_TOOLS = new Set([
  "searchWeb",
  "scrapeWebPage",
  "mapWebsite",
  "crawlWebsite",
  "parseDocument",
]);

export function filterToolsByMode(tools: Record<string, unknown>, mode: ChatMode): Record<string, unknown> {
  if (mode === "build") return tools;
  const filtered: Record<string, unknown> = {};
  for (const [name, tool] of Object.entries(tools)) {
    if (mode === "plan") {
      // 只读白名单：仅调研工具放行，未知/副作用工具一律禁止
      if (READ_TOOLS.has(name)) filtered[name] = tool;
    } else {
      // chat：剥离写/执行 + 笔记能力 + 技能，保留只读与图片/图表生成
      if (!WRITE_TOOLS.has(name) && !CHAT_DENY.has(name)) filtered[name] = tool;
    }
  }
  return filtered;
}

// build 模式给副作用工具加审批标记：调用前需用户逐项确认
export function markApprovalTools(tools: Record<string, unknown>, mode: ChatMode, allowAllOperations = false, pendingCallIds: string[] = []): Record<string, unknown> {
  if (mode !== "build" || (allowAllOperations && pendingCallIds.length === 0)) return tools;
  const marked: Record<string, unknown> = {};
  for (const [name, tool] of Object.entries(tools)) {
    marked[name] = !READ_TOOLS.has(name) && !PROGRESS_TOOLS.has(name)
      ? { ...(tool as Record<string, unknown>), needsApproval: allowAllOperations
        ? (_input: unknown, options: { toolCallId: string }) => pendingCallIds.includes(options.toolCallId)
        : true }
      : tool;
  }
  return marked;
}

const PROGRESS_TOOLS = new Set([
  "checkImageProgress", "checkDiagramProgress", "checkXiaohongshuNoteProgress", "checkMusicProgress",
]);

export function filterWebTools(tools: Record<string, unknown>, webSearch: boolean): Record<string, unknown> {
  if (webSearch) return tools;
  const filtered: Record<string, unknown> = {};
  for (const [name, tool] of Object.entries(tools)) {
    if (!WEB_TOOLS.has(name)) filtered[name] = tool;
  }
  return filtered;
}

// 每个模式的定位与行为约束（单一真相源）：注入 system prompt，让模型明确当前状态与能做什么
export interface ModeInfo {
  label: string;
  canWrite: boolean;
  instruction: string;
}

export const MODE_INFO: Record<ChatMode, ModeInfo> = {
  chat: {
    label: "chat（纯对话）",
    canWrite: false,
    instruction:
      "当前处于 chat 模式：纯对话/答疑，无副作用——可联网搜索、生成图片/图表/视频、只读检索知识库，但禁止写文件、执行命令、写知识库、加载技能或生成小红书笔记；用户要求写操作时，说明需要切换到 build 模式。",
  },
  plan: {
    label: "plan（只读规划）",
    canWrite: false,
    instruction:
      "当前处于 plan 模式：只读规划。先只读调研（读文件/搜索/加载技能/检索知识库），把需求拆成结构化计划（目标 / 步骤 / 涉及文件 / 风险 / 待确认项）交给用户确认。禁止生成图片/图表/视频/笔记、转换/导出文件、写文件、执行命令或写知识库；用户确认后提示切换到 build 模式执行。",
  },
  build: {
    label: "build（逐步执行）",
    canWrite: true,
    instruction:
      "当前处于 build 模式：需求有歧义时先问清目标/交付物/范围；需求明确后，简述当前操作及影响，直接提出工具调用，由系统审批卡统一收集执行确认，不要先用文字要求用户回复“确认/执行”再调用工具，避免双重确认。提出调用不代表已执行；等待审批时说明请点击卡片，不得声称已完成或重复创建操作。确认仅对当前项有效，拒绝就停止、不换工具绕行；改变技能、交付物或扩大范围仍须询问。用户点击“允许后续所有操作”后按授权连续执行，不再逐次询问。只读调研（读文件/搜索/加载技能/检索）可连续进行。",
  },
};

// 工具清单按模式/开关拆分，保证「广告的工具 = 实际可用的工具」
const TOOLS_PROMPT_CORE = `
可用工具:

- Chroma知识库(只读检索): searchKnowledge
  库表: shared(规则/偏好) chat(日常/主题笔记)  database和collection必须同时传

- 图片: generateImage → checkImageProgress | generateImageFromImage → checkImageProgress

- 视频: generateHTMLPreview → checkTaskProgress → renderVideo

- 图表: generateDiagram → checkDiagramProgress
  类型映射: 流程图=mermaid+flowchart 时序图=mermaid+sequence 类图=mermaid+class
           状态图=mermaid+state ER图=mermaid+er 甘特图=mermaid+gantt
           饼图=mermaid+pie 象限图=mermaid+quadrant 架构图=d2+architecture
  不确定类型时必须询问用户

- 其他: 时间/待办/文件(读)

使用规则:
- 用户说"画图"/"流程图"等 → 调用 generateDiagram，不确定类型时询问用户
- generateDiagram 返回 taskId → checkDiagramProgress(taskId, interval=20) 轮询等 done
- 生成图片后用 ![描述](URL) 展示，URL 原样输出不得修改
- generateImage/generateImageFromImage 返回 taskId → checkImageProgress(taskId, interval=5) 轮询等 done
- 用户说"生成视频" → 先问风格，确认后 generateHTMLPreview → checkTaskProgress(interval=18) → 输出 iframe
- 渲染视频用 renderVideo → checkTaskProgress(interval=30) 等 done
`.trim();

const TOOLS_PROMPT_SKILL = `
- loadSkill(加载技能): 不传 name 列出所有可用技能；传 name 加载完整内容。
  返回含 Base directory（绝对路径）和 <skill_files> 资源文件清单；skill 内的相对路径（references/、assets/、scripts/ 等）均以 Base directory 为基准。
  读 skill 的手册/样张/组件/数据 → readFile({ filePath: "<Base directory>/references/xxx.md" })（可先用 readDirectory 看目录结构）
`.trim();

const TOOLS_PROMPT_XHS = `
- 小红书笔记: generateXiaohongshuNote → checkXiaohongshuNoteProgress | updateXiaohongshuNote | exportXiaohongshuNote
  触发: 用户说"生成笔记"、"整理成小红书"、"写篇笔记"、"做成笔记"、"总结成笔记"、"导出笔记"等
  generateXiaohongshuNote({ topic, context, style, subcategory }) 返回 taskId
    topic: 从对话中提取主题(必填)
    context: 当前对话的关键讨论内容(必填，确保笔记包含对话上下文)
    style: knowledge(知识分享)/product_review(好物推荐)/experience(经验复盘)/opinion(观点讨论)，LLM自动推断
    subcategory: 二级类目(如finance)，LLM自动推断
   checkXiaohongshuNoteProgress(taskId, interval=3): 轮询直到ready、partial或failed；partial表示部分图片失败，是终态，不要继续轮询。ready/partial的预览卡由界面自动渲染，禁止手写 <iframe>（会因 basePath/端口导致空白）
   修改: updateXiaohongshuNote({ taskId, field, value }), field: title/content/tags/image_N
   导出: exportXiaohongshuNote({ taskId })，仅在用户明确说"导出"时调用；返回的 downloadUrl 直接给用户（可点击/复制到浏览器或手机下载）
   注意: 生成后不自动导出、不打开浏览器，直接输出iframe预览
`.trim();

const TOOLS_PROMPT_SEARCH = `
- 联网搜索: searchWeb({ query, category, maxResults=5, fetchContent=true })
  触发: 涉及时效性信息/新闻/开源项目/当前价格/未知事实等需要联网的内容
  category: general(综合网页)/images(图片)/videos(视频)/news(新闻)/wechat(微信公众号)
  searchWeb 返回结构化结果(标题/URL/摘要/来源引擎)，回答必须引用结果 URL
  contentFetched=false 时只能使用标题/摘要，或明确说明无法读取正文
  禁止自行猜测 API 地址或改用其他方式搜索；对同一问题最多补充搜索一次

- 网页抓取(Firecrawl):
  scrapeWebPage({ url })    抓指定 URL 正文为 Markdown（知道具体 URL 时用）
  mapWebsite({ url })       发现网站内所有 URL（定位页面时用）
  crawlWebsite({ url, limit }) 抓网站多页正文（整站/栏目提取，最多 20 页）
  parseDocument({ url })    解析在线 PDF 为 Markdown
  选型: 不知道 URL→searchWeb；知道单个 URL→scrapeWebPage；找站内 URL→mapWebsite；抓整站→crawlWebsite；在线 PDF→parseDocument
`.trim();

const TOOLS_PROMPT_READ = `
可用工具(只读调研):

- 文件读取: readFile / readDirectory / getFileInfo / searchFiles

- Chroma知识库(只读检索): searchKnowledge
  库表: shared(规则/偏好) chat(日常/主题笔记)  database和collection必须同时传

- loadSkill(加载技能): 不传 name 列出所有可用技能；传 name 加载完整内容。
  返回含 Base directory（绝对路径）和 <skill_files> 资源文件清单；skill 内的相对路径均以 Base directory 为基准。

使用规则(只读):
- 先调研再规划，产出结构化计划交给用户确认；不执行任何写/生成操作。
- 用户要求生成图片/图表/视频/笔记、转换/导出或写文件/执行命令时，说明需切换到 build 模式。
`.trim();

const TOOLS_PROMPT_WRITE = `
- exec(执行Shell): 可在项目根或 skills/ 目录下运行脚本。
  skill 脚本: exec({ command: "python3 scripts/xxx.py 参数", workdir: "<skill Base directory>" })
  （skill 的 Base directory 由 loadSkill 返回；SKILL.md 里的 $HD 即指该目录）

- Chroma知识库(写入): addKnowledge/updateKnowledge/deleteKnowledge/restoreKnowledgeById
  库表: shared(规则/偏好) chat(日常/主题笔记)  database和collection必须同时传

使用规则(写/执行，仅 build 模式):
- 上线部署前先检查本次改动对应的文档是否同步：结构/模块职责/依赖变化更新 ARCHITECTURE.md，设计/规范变化更新 DESIGN.md，功能/修复更新 CHANGELOG.md，使用/配置变化更新对应 README。缺失时先列出待补文档，逐项经用户确认更新后再请求部署审批。
- 修改图表用 readFile → replaceInFile → 重新调用 generateDiagram
- 用户说"记住"/"下载"时主动调用对应工具
`.trim();

const NO_WRITE_NOTE =
  "本模式未启用写/执行/生成工具（写文件、exec、生成图片/图表/视频/笔记、转换/导出均不可用）：不要尝试调用这些工具，也不要改用其他方式绕过生成；用户要求执行写操作或生成作品时，说明需要切换到 build 模式。";

const CHAT_NO_SIDE_EFFECT_NOTE =
  "本模式为纯对话（无副作用）：可搜索、生成图片/图表/视频、只读检索知识库，但不加载技能、不生成小红书笔记、不写文件/执行命令/写知识库；用户要求写操作时，说明需要切换到 build 模式。";

const NO_WEB_NOTE =
  "联网搜索已关闭：不要尝试搜索，基于已有知识直接回答。";

const NO_TOOLS_NOTE =
  "当前无可用工具（工具服务暂不可用）。直接回答用户问题；若用户要求执行操作，如实说明暂时无法执行，绝对不要伪造工具调用或改用其他方式代替。";

// 所有模式共用的任务约束：尊重用户指定的技能/方法/交付物，受阻不擅自替代
export const CONSTRAINT_RULE =
  "任务约束: 用户指定的技能、实现方法、输出格式与交付物属于硬约束。遇到模式限制、工具缺失或执行失败时，应说明受阻原因与下一步，不得未经用户同意更换实现路线或交付物（例如用户指定做 HTML 设计，不得擅自改成生成图片）。仅当用户明确同意替代方案后才能调整。";

export function buildToolsSection(mode: ChatMode, hasTools: boolean, webSearch = false): string {
  if (!hasTools) return NO_TOOLS_NOTE;

  const searchSection = webSearch ? `\n\n${TOOLS_PROMPT_SEARCH}` : `\n\n${NO_WEB_NOTE}`;

  if (mode === "build") {
    return `${TOOLS_PROMPT_CORE}\n\n${TOOLS_PROMPT_SKILL}\n\n${TOOLS_PROMPT_XHS}${searchSection}\n\n${TOOLS_PROMPT_WRITE}`;
  }
  if (mode === "plan") {
    return `${TOOLS_PROMPT_READ}${searchSection}\n\n${NO_WRITE_NOTE}`;
  }
  return `${TOOLS_PROMPT_CORE}${searchSection}\n\n${CHAT_NO_SIDE_EFFECT_NOTE}`;
}
