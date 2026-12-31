# 代码实现说明

> **本文档是"代码现在怎么组织"的单一真相源**：目录结构、模块职责、各子系统实现机制。
> 设计决策 / 规范 / 约定 / 部署见 `DESIGN.md`；版本变更历史见 `CHANGELOG.md`。
>
> **同步规则**：目录结构 / 模块职责 / 包依赖发生变化时同步更新本文档；纯逻辑改动不涉及结构的不用动。

## 包拓扑

### 测试归属

测试统一使用包级`test/`（非`tests/`）。`tasks/test/<任务名>/`集中任务测试，控制子职责放`beike-houses/control/`测试子目录；`tasks/lib/`仅通用实现。`tasks/test/run.js`递归发现`.test.js`，`npm run test:tasks`纳入根`npm run test`门禁，`test:beike-houses`跑子集。ai-chat的7个TS测试归入`packages/ai-chat/test/`，`test:mm`通过tsx执行；原shared/test中的ai-chat专属测试已迁回。shared内历史工作流测试本轮未迁移。测试默认使用临时数据与模拟外部边界，不调用生产SSH/网站/通知。

```
npm workspaces（根 package.json，packages/*）

@app/shared ──── 公共叶子：logger / network / utils / llm / capability（被所有包裸导入）
     ▲
     │ 依赖
     │
ai-chat（Next.js，组合根）──注册──▶ workflows / tasks / mcp / skills
     │                                （能力 100% 在包内，ai-chat 只留挂载点）
     ├─ stdio spawn ──▶ mcp（36 tools，自包含）
     ├─ stdio spawn ──▶ chromadb（Python standalone :8000）
     └─ catch-all 委托 ─▶ @app/workflows/http、@app/tasks/http

tasks/scheduler.js（常驻 cron 进程，独立于 ai-chat）
```

原则：**ai-chat 只做注册，不写能力逻辑**；能力包自包含（含自己的 HTTP 动作声明）；模板不 import engine（cli 是子进程组合层）。

## 目录结构

```
xiaoshengkai-ai/
├── package.json                # npm workspaces 根配置
├── .env / .env.example         # 共享环境变量
├── DESIGN.md                   # 设计决策 / 规范 / 部署
├── ARCHITECTURE.md             # 本文档（代码实现说明）
├── CHANGELOG.md
├── config/
│   ├── network.json            # 端口 / host 单一真相源
│   └── README.md               # 字段 + 消费者清单
├── scripts/                    # 部署 / 运维脚本
│   ├── prod.sh / dev.sh / stop.sh / log.sh   # prod.sh：体检→门禁→stop→start→暴露自适应→自检（见「生产部署」）
│   ├── deploy.sh             # Mac 侧发版编排（npm run deploy）：永远 master，pull origin 90s 超时→bundle 兜底→prod.sh→状态轮询→公网冒烟五连；`deploy:smoke` 前置短路=仅冒烟
│   ├── deploy-common.sh      # deploy/sync/prod 共享解析：DEPLOY_TARGET/DEPLOY_PATH（env>.env）+ public_url 单源
│   ├── sync.sh               # 部署同步：env / site(server→Mac 镜像) / site-push / migrate-data / backup(30min) / conv-pull(server→Mac 对话) / data-pull(server→Mac 运行数据，本地优先) / install-cron / uninstall-cron / harden
│   ├── log-wrap.js             # 子服务/后台工作流日志包装（spawn → 按行解码 stdout/stderr → services 或 LOG_GROUP 指定分组的按日日志）
│   ├── proxy.cjs               # 反向代理（serve site/ + 转发 /ai；默认回环、PROXY_BIND 可放开；静态服务带路径穿越防护；博客「需登录路径」按 data/settings/auth-paths.json 校验 Cookie）
│   └── fix-transformers-mjs.mjs / compress-images.cjs
├── data/                       # 运行时数据（chroma / tasks / settings / static / workflows / xhs-tasks / exports / merchant-takeout）
├── logs/                       # 日志（app/ + tasks/ + services/ + workflows/）
├── site/                       # 博客静态文件
└── packages/
    ├── shared/                 # 跨包共享模块（@app/shared workspace 包，裸导入）
    │   ├── package.json        # name: @app/shared（private, type: module）
    │   ├── capability.js       # 通用能力 dispatcher（actions.json 4 原语）
    │   ├── image-preview.js    # 图片预览压缩：sharp 长边1600+JPEG q85、伴生 .preview.jpg 缓存（预览用，导出用原图）
    │   ├── auth.js             # 登录鉴权：密码校验（data/auth.json 优先，.env 兜底）/ HMAC token 签发校验（含密码指纹）/ 防爆破计数
    │   ├── egress.js           # 内网出口层：白名单域名走反向隧道（SOCKS），其余直连；installEgress 补丁 globalThis.fetch
    │   ├── media.js            # 媒体库：data/media/<token> + index.json（原子写）；128-bit 随机 token（base64url），addMedia（可选 source 来源标识）/addLink/getMedia/listMedia/deleteMedia/findMediaBySource（source 幂等查 token）
    │   ├── logger.js           # 统一日志：正序追加、本地日期轮转、7天清理；archiveLegacyLogs 原样归档 tasks/workflows 旧命名
    │   ├── network.js          # loadNetworkConfig 共享读取器
    │   ├── utils.js            # sleep / shortId / downloadsDir / withTimeout（网络调用硬超时兜底）
    │   ├── test/               # 共享测试（auth / capability / llm-dispatch / tts-timeout / engine-status / ai-chat-multimodal / comic-workflow / conversations-store / merchant-takeout-store / image-preview / media）
    │   └── llm/                # LLM 共享封装
    │       ├── index.js        # callLLM / generateTTS / generateBGM / generateMusic / generateImage / provider 读取
    │       ├── config.js       # providers.json / selection.json fresh-read（真源，env 兜底）
    │       ├── models.js       # 模型基础元数据单一来源（上下文窗口、核验日期、官方来源）；支持调用方按接入端点覆盖
    │       │                   # 同时维护 SEEDREAM_MODELS 正式ID/旧别名/透明背景支持，设置页与火山适配器共用，默认5.5
    │       ├── balance.js      # 模型概况余额/可用性查询（差异抹平：deepseek 余额 / 火山 GetAFPUsage / minimax·glm·qwen 探测）
    │       ├── parse-json.js   # 容错 JSON 解析
    │       └── providers/      # deepseek.js / glm.js / minimax.js / qwen.js / volcengine.js(Seedream 图片)
    ├── ai-chat/                # 业务服务（Next.js，组合根）
    │   ├── src/
    │   │   ├── instrumentation.ts      # 启动时 initSettings + spawn chroma
    │   │   ├── proxy.ts                # 全局鉴权卡口（Next 16 proxy，见「登录鉴权」）
    │   │   ├── lib/
    │   │   │   ├── chat/        # context.ts：预算估算/完整可见历史序列化/检查点/分块整理/关键词查回；validate-history.ts：API 消息校验
    │   │   │   ├── core/        # LLM 基础设施：embedding / workflow-model / fetch-interceptors
    │   │   │   ├── strategies/  # chat 路由：chat-strategy + 4 provider strategy（deepseek/glm/minimax/qwen，classifyTask 在 deepseek.ts）
    │   │   │   ├── multimodal/  # 附件处理：attachment / image / video(仅 stripVideos) / pipeline / preprocess(vision 逐图描述→内联替换消息占位符，附公网原图 URL：本地图按需注册媒体库 kind=chat-upload，供模型调图生图工具) / modality-detector / multimodal-config / mime
    │   │   │   ├── rag/         # retrieve.ts / vector-store.ts / chroma-server.ts
    │   │   │   ├── settings/    # store / init / dispatcher / types
    │   │   │   ├── services/    # manager.ts：packages/services/* 清单扫描 + 启停/健康检查（服务监控）
    │   │   │   ├── mcp-client.ts
    │   │   │   ├── modes.ts           # chat/plan/build：plan只读白名单；build除只读/进度查询外默认审批（markApprovalTools）；按模式拼提示词，含部署前文档核对
    │   │   │   └── utils/       # utils(cn+BASE) / types / cost / env
    │   │   └── app/
    │   │       ├── (main)/      # page（对话）/ memory / schedule / workflow（三层：主页类型卡片 → type/[templateId] 类型列表 → execution/[id] 详情）/ logs（日志页）；聊天页含「小盛开」桌宠 `components/chat/desktop-pet.tsx`（SVG/CSS 轻量实现，响应 status/mode/联网/上传状态，仅 2xl 宽屏浮动、pointer-events-none、尊重 reduced-motion）
    │   │       ├── workflow/execution/[id]/design/ # 户型全屏设计工作室（(main) 组外，只继承根布局，h-dvh 铺满；复用 floorplan-viewer + 内置 AI 微调对话框；generate 完成后执行页自动跳转一次）
    │   │       ├── login/       # 登录页（(main) 组外，Neo-Brutalism 居中卡片）
    │   │       ├── api/         # chat / memory / settings / services / conversations / logs / note / exports / auth(login·logout·change-password) / tools(file-qr·server-status·merchant-takeout) ... + workflows、tasks 仅 catch-all 挂载点
    │   │       ├── note/[taskId]/page.tsx
    │   │       ├── logs/page.tsx        # 日志页：分组（app/tasks/services/workflows/backup）+ 文件选择 + tail 自动刷新 + 下载
    │   │       ├── preview/[taskId]/route.ts
    │   │       ├── m/[token]/route.ts   # 公开媒体服务（token 查表 → Range 流式；proxy.ts 豁免 /m/*）
    │   │       ├── tools/               # 工具菜单：page.tsx（列表，读 @app/tools/registry）+ file-qr/server-status/merchant-takeout 薄 page（委托 @app/tools）
    │   │       ├── settings/page.tsx
    │   │       └── layout.tsx / globals.css
    │   ├── scripts/             # generate-embeddings / verify-migration
    │   └── package.json
    ├── mcp/                     # MCP 工具服务（36 tools，详见「MCP 系统」）
    ├── skills/                  # 技能模块（image-styles / blog / github-gem-seeker / xiaohongshu-note / task / joke-comic / huashu-design）
    ├── tools/                   # 工具包 @app/tools（workspace）：实现全在包内，ai-chat 只留薄 Next 路由委托
    │       ├── package.json             # exports 显式 client/server 子路径（无混合 barrel）
    │       ├── registry.ts              # 工具菜单元数据（静态 typed，取代旧 tool.json）
    │       ├── client/                  # base(BASE)/ui(ToolsUiProvider 注入宿主 ConfirmDialog)/tools-page
    │       ├── file-qr/                 # 文件转二维码：上传(视频转码/图片·PDF 直存)或粘贴链接 → 媒体库 → 二维码
    │       ├── server-status/           # 服务器状态：监控 CPU/内存/磁盘/负载/网络/系统信息（纯 Node os + fs.statfs + /proc/net/dev）
    │       └── merchant-takeout/        # 外卖开店模拟器：数字店铺沙盘（领域模型 + data/merchant-takeout/stores JSON 存储；模型工厂由 ai-chat 注入）
    ├── services/                # 独立常驻服务（非 npm workspace 内聚目录）
    │   ├── search/              # 联网搜索服务（本地 SearXNG + Firecrawl Cloud 正文抓取）
    │   └── corp-egress/         # 内网出口隧道（Mac 侧常驻：本机 SOCKS5 + ssh -R 反投给服务器，见「内网出口」）
    ├── tasks/                   # 定时任务（@app/tasks，详见「定时任务系统」+「贝壳房源跟踪」）
    │   └── tasks/beike-houses/  # 贝壳房源跟踪（config/collection/fetcher/parser/filter/diff/store/run-lock/generate-dashboard；25小区分时队列）
    │   └── tasks/model-watch/   # 模型观察站（fetcher.js 拉原生 /models + OpenRouter 全球清单 → market.json；每日读 selection/providers 与 snapshot diff，产出 report + dashboard.html；不自动切换/上线）
    └── workflows/               # 工作流引擎（@app/workflows，详见「工作流系统」）
        ├── package.json
        ├── actions.json         # 引擎级 HTTP 动作声明（18 个：执行 10 + 资产库 8）
        ├── http.js              # 能力 HTTP 入口（合并引擎+模板 actions）
        ├── cli.js               # 命令行入口（子进程组合层）
        ├── engine.js            # 工作流执行引擎（纯步骤编排，无 video 概念）
        ├── lib/
        │   ├── executor.js      # 步骤执行 + 模板加载
        │   ├── state.js         # DATA_DIR / LOG_DIR / readState / writeState / saveVideoVersion（engine 与模板共用）
        │   ├── assets.js        # 资产库 handler（角色参考图 / 风格，工作流级通用）
        │   ├── skip-when.js     # skipWhen 条件求值（engine 与模板共用）
        │   ├── tweak-auto.js    # tweak 全流程编排（running→tweak→auto→done/failed）
        │   └── step-types/      # ai.js / script.js / tool.js
        └── templates/
            ├── vibe-video/      # 知识视频（4 步：storyboard[awaitInput 确认]→html[骨架填充+冒烟]→render[逐帧]→quality-check；v0.11.64 取代 video-generation/tech-video）
            │   ├── assets/      # skeleton.html（render(t) 骨架：vibe/糖果双主题+横竖画幅参数化+五区+母题库）+ fonts/（本地化字体集）
            │   ├── narrative-rules/ # 叙事方法论文档（结构/讲解设计/双语字幕文体/逐拍骨架）
            │   ├── actions.json # 模板级动作（vibe-storyboard-confirm / vibe-generate-content）
            │   └── lib/         # storyboard（双语分镜）/ html-builder（数据组装+章节场景分批+冒烟校验）/ render（puppeteer 逐帧+ffmpeg 管道）/ quality-gate / browser（Chromium 发现）/ media-utils / schema / prompt / generate-content
            ├── comic-generation/# 漫画生成（2 步：script/generate-pages）
                ├── actions.json # 模板级动作（export / scene-group / generate-content）
                └── lib/         # storyboard / generate-pages / tweak / scene-groups / export / generate-content
            ├── floorplan-remodel/# 户型改造（2 步：parse/generate；CV 像素几何+vision 语义→人工确认底图→符号锚点方案→四视图交付：原始建筑图/平面布置图/效果图/俯视平面图）
                ├── actions.json # 模板级动作（floorplan-upload / confirm-structure）
                ├── rules.json   # 户型规则（尺寸下限+设计准则）
                └── lib/         # parse（视觉+sharp 墙像素 mask 吸附+quality.json）/ generate（承重硬校验+可拆白名单+按方案判定不回退+四视图编排）/ floor-model（统一 FloorModel：毫米坐标 model.json、原子写 revision、unknown/bearing/nonBearing 墙类型、标定比例尺、结构自检）/ topology（half-edge 平面图面提取：端点吸附/T型切分/交叉切分/房间多边形/开边检测/matchRoomsToFaces）/ model-handler（GET/PUT floorplan-model：revision 乐观并发+标定+确认门禁）/ scene-3d（确定性场景 DTO：拆墙剔除/新墙入列/门窗保关联，供前端 Three.js）/ metrics（px→mm/面积/房间类型）/ confirm（confirm-structure：写回结构+confirmed 盖章）/ render（纯二维矢量+门窗符号+洁具图元）/ render-arch（原始建筑图尺寸标注+平面布置图家具俯视图元库）/ generate-render（效果图人视点+俯视鸟瞰图生图+STYLE_PROMPTS）/ snap（墙像素 mask/吸附/外围 bbox）/ anchors（符号锚点+resolveFurniture 家具解析）
            └── person-research/# 人物公开信息研究（姓名+线索→搜索去重抓取→LLM 聚类候选→awaitInput 停靠人工选定→多轮定向研究+商业版图→证据归并→版本化报告）
                ├── actions.json # 模板级动作（research-select / research-continue / research-report）
                ├── PLAN.md      # 设计文档（V1~V4 路线）+ IMPLEMENTATION.md（实现计划）
                └── lib/         # discovery（高精度首搜+受控扩搜）/ research（断言纠错+整人否定+redirect 重新识别+商业二跳+漏斗）/ relevance（评分+负向锚点+边界复核管线）/ cluster（聚类复用）/ report / prompts / evidence（归并+连坐排除+重编号）/ queries / normalize / search-client / privacy / store / handlers
```

## 能力注册机制（v0.11.0）

### 聊天工作上下文

贝壳恢复控制：Mac `control/worker.js` 收到恢复指令后先调用 `export-cookies.js#exportCookies`，从本机 Chrome 原子同步登录 Cookie；失败回传错误并保持暂停，成功才执行 resume，随后发布页面。Cookie 不传到服务器，不自动登录或立即采集。

- `shared/llm/models.js` 统一维护型号上下文窗口、官方来源与核验日期；`providers.json` 可选 `contextWindows: { "型号": token数 }` 覆盖实际端点限制，未知型号保守使用 32768。
- `ai-chat/src/lib/chat/context.ts` 负责预算估算、可见历史完整导出、检查点前缀 hash、分块交接整理与关键词/索引查回；`api/chat/context-manager.ts` 用实际聊天模型生成摘要并持久化检查点，自动/手动复用。估算无外部 tokenizer，非 ASCII 按 UTF-8 字节保守计数，文件独立预留视觉预算。
- 完整 `messages` 始终留在会话文件；`context`（summary/through/prefixHash/createdAt/usage）只控制后续模型输入。保留最近约 15k 估算 token，按完整用户轮次切分。历史编辑使检查点失效，普通保存保留有效检查点。
- 输入先从存储还原 `__trimmed` 工具数据，再做预算/摘要；附件仅处理选中的工作上下文。只读 `searchConversationHistory` 按关键词/消息索引查回当前会话旧文本和工具事实，不接受其他会话 ID。
- 会话原子落盘；摘要提交检查前缀未变化；旧版单条摘要不能覆盖完整历史。服务端在流结束时持久化结果。失败/截断/摘要缺结构/预算不足均拒绝切换。单轮工具结果过大时门禁终止本轮，下轮继续整理，不静默裁剪结果。
- 手动入口「整理当前阶段」仅创建检查点、不替换页面消息；自动整理 usage/上下文预算进入回复 metadata，侧栏展示缓存读取与自动整理 token，金额沿用现有估算口径。

ai-chat 对 workflows/tasks 只保留 1 个 catch-all 挂载点（`app/api/{workflows,tasks}/[[...path]]/route.ts`，10 行纯委托），能力 100% 在包内。

```
请求 → catch-all → 包 http.js（合并 actions）→ @app/shared/capability.js dispatcher
     → 按 actions.json 匹配 method+path → 执行原语 → Response
```

**4 原语**（`capability.js`）：

| 原语 | 行为 | 使用方 |
|---|---|---|
| `cli` | spawn `node cli.js <command> <json>`，解析 stdout JSON；支持 required 校验 / notFound→404 / timeout / detached fire&forget | workflows 通用动作 |
| `stream` | 文件流 + Range 206 + 穿越守卫 + MIME；`?preview=1` 图片走 `image-preview` 压缩小图（漫画页/角色图/anchors） | file/*、assets/characters/* |
| `upload` | formData 收文件写盘（扩展名白名单） | BGM 上传 |
| `custom` | 包内 JS handler（http.js 静态注入函数） | generate-content / tasks 全套 |

**动作声明位置**：

- `workflows/actions.json`：引擎级 18 动作（执行 10：templates / execute / executions / get / delete / file / next / auto / retry / skip；资产库 8：characters 列表/生成/保存/删除/文件流 + styles 列表/创建/删除）
- `templates/<name>/actions.json`：模板特有动作；vibe-video 声明 vibe-storyboard-confirm / vibe-generate-content；comic-generation 声明 export / scene-group / generate-content；http.js 启动时扫描合并，method+path 重复即抛错
- `tasks/actions.json`：list / run / edit（handler 在 `tasks/lib/handlers.js`）；仪表盘已移出 API——`app/tasks/[name]/route.ts` 页面路由直连 handleDashboard，`/ai/tasks/<name>` 免登录公开

**路径匹配**：`:name` 捕获段、尾部 `*` 捕获剩余段；`required` 对 undefined/null/"" 判缺（`version=0` 合法）。

**关键约定**：被 Next webpack 打包的代码（各包 http.js / handlers.js）用 `process.cwd()`（= packages/ai-chat）定位磁盘文件，不用 import.meta.url；纯 node 代码（cli / engine / 模板）用 import.meta.url。

共享 LLM 配置读取器 `packages/shared/llm/config.js` 同时服务上述两种环境：`LLM_SETTINGS_DIR` 优先；cwd 名为 `ai-chat` 时上两级定位 `data/settings`（与设置写入器一致），其他纯 Node 调用使用模块相对路径。设置页 `/api/settings/balance` 读取同一配置源并调用 `balance.js`；模型圆点表示 Provider 级余额/聊天探测结果，不是每个候选模型的独立能力验证。

## 知识库架构

### 多库多表

```
shared/  — 规则、偏好、个人信息
  └── base_knowledge

chat/    — 聊天产生的内容，按主题分 collection
  ├── chat_knowledge（默认）
  └── learn-<主题>（学习笔记，如 learn-finance）

code/    — 编码记忆，按项目名分 collection
  └── <项目名>（basename(process.cwd())）
```

### RAG 预检索

`retrieve.ts` 动态获取 shared + chat 所有 collection，不做硬编码。`listCollections(database)` 函数（60s 缓存），未来任何新 collection 自动纳入检索。

### 工具使用

- `addKnowledge`: 主题笔记 → `database="chat" collection="<命名>"`，一般对话 → `database="chat"`（不传 collection）
- `searchKnowledge`: 默认搜 shared + chat/chat_knowledge，传 database 和 collection 时搜 shared + 指定库表
- `searchKnowledge` 每个 collection 取 `topK * 3`，合并后截断，避免跨 collection 遗漏

## SKILL 系统

```
Skills = 知识 + 资源 + 脚本（What）   ← 目录包：SKILL.md 入口 + references/ 手册 + assets/ 样张/组件 + scripts/ 脚本
MCP    = 执行（How）                   ← 工具函数，执行具体操作（file 读资源、exec 跑脚本）
```

```
用户提问
  → route.ts 启动时扫描 packages/skills/ 目录，构建 SKILL_LIST
  → SKILL_LIST 注入 system prompt（<available_skills> 段，读 SKILL.md 的 frontmatter）
  → AI 根据用户需求判断是否需要加载 skill
  → AI 调用 loadSkill({ name }) 获取 SKILL.md 全文 + Base directory + 资源文件清单
  → AI 按 SKILL 指引执行：readFile 读 references/assets，exec 在 skill 目录跑 scripts（build 模式）
```

目录：`packages/skills/` 下 image-styles（73 种图片风格）/ blog / github-gem-seeker / xiaohongshu-note / task / joke-comic（黑色幽默段子漫画）/ huashu-design（设计 skill，含 references/assets/scripts 完整目录包），每个含 `SKILL.md`。frontmatter（`name` + `description`）解析统一走 `@app/shared/skill-frontmatter.js`（支持 `>`/`|` 多行描述），ai-chat 的 `buildSkillList` 与 mcp 的 `loadSkill` 共用，不再各自实现。

## 工具系统与媒体库

```
工具菜单（薄框架）                    媒体库（公开分享资产）
packages/tools/registry.ts           data/media/<token> + index.json（原子写）
  → /tools 列表页读 registry           token = 128-bit 随机 → base64url（约 22 字符）
  → /tools/<id> 各工具独立 page        URL 无目录/扩展名/原名，mime 服务端查表
  → /api/tools/<id> 各工具独立 route   GET /m/<token> 公开服务（Range 流式）
```

- **工具包 `@app/tools`**（workspace，实现全在包内）：`registry.ts` 静态声明工具菜单元数据（取代旧 `tool.json` 运行时扫描）。每个工具在包内自包含 `client/`（page + components）与 `server/`（API handler），`package.json` 用显式 `exports` 区分 client/server 子路径（**不建混合 barrel**，避免把 node 依赖打进客户端 bundle）。`ai-chat` 只保留 Next.js 必需的路由壳：页面 `export { default } from "@app/tools/<id>/client"`（需要宿主 ConfirmDialog 的用 `ToolsUiProvider` 注入）、API `export const GET/POST/... = <id>Handlers.*`。工具包不反向依赖 ai-chat（无 `@/` import），仅依赖 `@app/shared` 与第三方包；AI 模型能力由 ai-chat 通过 handler 工厂注入（`createReportHandlers(getWorkflowModel)` 等）。
- **媒体库** `@app/shared/media.js`：`generateToken`（`crypto.randomBytes(16).toString("base64url")`，不可猜测）/ `addMedia`（copyFile + 写索引，token 撞车重生成）/ `addLink`（链接条目：只写索引不落文件，`kind:"url"`+`targetUrl`）/ `getMedia`（isValidToken `^[A-Za-z0-9_-]{16,64}$` 拒绝穿越/注入）/ `listMedia` / `deleteMedia`（硬删文件+索引条目，链接即刻 404；url 类无文件仅删记录）。`MEDIA_DIR` env 可覆盖存储根（测试用）。定位同 capability：webpack cwd=packages/ai-chat（上两级=仓库根）。聊天上传图由 preprocess 按需注册（`kind:"chat-upload"` + `source:"chat-upload:<filename>"` 幂等），file-qr 列表过滤该 kind 不混入。
- **公开路由** `GET /m/<token>`（`app/m/[token]/route.ts`）：token 查表 → Range 流式（`206`/`416`/`Accept-Ranges`，支持 `bytes=start-end`/`start-`/`-suffix` 后缀 Range——浏览器 PDF 查看器依赖后缀 Range 拿 xref 尾部）、`Cache-Control: public, max-age=31536000, immutable`。`proxy.ts` 豁免 `pathname.startsWith("/m/")`（公开，同 `/tasks/*`）；`proxy.cjs` 转发 `req.url.startsWith('/m/')`（否则落到 site/ 静态 404）。此路由是共享媒体基础设施，留在 ai-chat，不归 file-qr 私有。
- **工具边界**：工具是「确定性单步操作」（上传→转码→二维码），无 AI、无状态机，区别于工作流（AI 驱动多步骤有执行状态）。工具菜单是薄框架——列表页读 `@app/tools/registry`，每个工具的 page/api 实现在工具包内、ai-chat 只留静态路由委托（不做运行时动态 import，保持类型安全）。加工具 = registry 加一条 + 工具包内加 client/server 模块 + ai-chat 加一个薄 page + 一个薄 api route。
- **file-qr 工具**：`/api/tools/file-qr`（POST 按 content-type 分流：multipart → 按扩展名分流 `视频(mp4/mov/webm/avi/mkv)→ffmpeg 转 H.264 libx264 -preset veryfast -crf 23 -pix_fmt yuv420p -c:a aac -movflags +faststart`、`图片(png/jpg/jpeg/gif/webp)≤20M`、`PDF≤50M` 直存，MIME 由扩展名查表不信任客户端 content-type；json `{url,title}` → `new URL` 校验 http/https → addLink。返回 `{token,url,title,kind}`，文件类 `url=/m/<token>`、链接类 `url=targetUrl`；GET 列表；DELETE 删）。前端 `/tools/file-qr` 列表入口 + 「新建二维码」弹窗（tab 上传文件/粘贴链接），`window.location.origin` 拼 `/m/<token>`（链接类直接用 targetUrl）并用 `qrcode` 生成二维码（不落盘，确定性可重生成）。临时文件转码后即删。**服务器 ffmpeg**：复用 prod.sh 自动维护的 `data/bin/ffmpeg`（7.0.2-static，含 libx264，PATH 前置），转码直接可用。
- **server-status 工具**：`/api/tools/server-status`（GET，纯 Node 零外部命令）——CPU（`os.cpus()` 双采样 ~800ms 差值算使用率，含每核）/ 内存（`os.totalmem/freemem`）/ 磁盘（`fs.statfs('/')` 含 inode）/ Swap（Linux `/proc/meminfo`，非 Linux null）/ 负载（`os.loadavg`）/ 网络吞吐（读 Linux `/proc/net/dev` 双采样差值，非 Linux 返回 null 前端隐藏）/ Node 进程 RSS / 系统信息（hostname/platform/arch/Node 版本）。前端 `/tools/server-status` 轮询 5s + 手动刷新，bento 布局：3 张 hero 大卡（CPU/内存/磁盘，`text-4xl` 数字 + 厚进度条 + 每核竖条）+ 5 张次卡（网络/负载/运行时长/Swap/Node 内存）+ 整行系统信息；进度条 <60% 绿 / 60-85% 黄 / ≥85% 红。

## 外卖开店模拟器（merchant-takeout 工具）

### 当前模块职责

菜单/门头制作：`lib/design.ts` 定义独立物料 schema、首次外卖菜单投影及可信内容槽绑定；`design-store.ts` 在 `data/merchant-takeout/designs/<storeId>/<menu|sign>/` 原子存草稿、生成记录、发布指针及 PNG/PDF，revision 仅随草稿保存递增；`design-render.ts` 读取项目 huashu-design 排印/内容指导，AI 生成受限 HTML/CSS，Puppeteer 禁脚本/外部请求、内嵌既有中文字体、边界校验后渲染。`server/design.ts` 提供同一鉴权 API 的资料/资源 GET 和动作 POST，ai-chat 薄路由注入模型（low 思考档）及 Next after 后台执行。`client/components/design-studio.tsx` 复用原生 dialog 实现制作/记录/预览，第一关门头、第四关线下菜单入口；数字店铺设施可打开发布预览，门头 PNG 以保比例方式贴到 3D 招牌，发布/撤下后刷新。工具包显式声明既有 puppeteer 依赖，宿主将其 external。`scripts/check-merchant-design.ts` 提供真实 Chromium 检查及可选 `--ai` 实测，运行 cwd 为 packages/ai-chat；`DESIGN_CHECK_OUTPUT` 可保存实测产物。

实现全部位于 `packages/tools/merchant-takeout/`；`ai-chat` 只提供页面/API 薄路由与模型注入，已无 `src/lib/merchant-takeout`。

| 层 | 职责 |
|---|---|
| `client/page.tsx` / `store-page.tsx` | 店铺列表、加载与错误态；详情挂载工作台 |
| `client/components/workbench.tsx` | URL 视图、六关/3D/结果编排；串行自动保存与 CAS 冲突处理 |
| `client/components/*editor*` / `*panel*` | 草稿编辑、计算预览和明确采用；竞店抽屉由原生 dialog portal 挂载 |
| `lib/schema.ts` / `types.ts` | strict v5 持久化真源及推导类型 |
| `lib/store.ts` / `snapshots.ts` / `*-store.ts` | 店铺、快照、报告、助手会话的校验和原子存储 |
| `lib/audience-potential.ts` / `school-affiliation.ts` | 人口情景、大学校区去重和代表入口 |
| `lib/demand-flow.ts` / `market-capacity.ts` | 容量需求、客群/目的地统一分配及门禁 |
| `lib/annual-forecast.ts` / `forecast-snapshot.ts` | 确定性年度预测及紧凑历史需求快照 |
| `lib/calculate.ts` / `delivery.ts` | 财务与配送计费，优先消费已采用预测快照 |
| `server/*.ts` | strict 请求边界、可信资料读取、模型调用和依据/采用校验 |

UI 复用宿主 `globals.css` 的主题 token 与 `brutal*` 类。`.merchant-ui` 覆盖列表、详情与 portal 竞店抽屉，统一 details 指示、焦点、小手和禁用态，不作用于其他工具。

### 市场容量预测

- `store.ts` 用文件inode/size/mtimeNs/ctimeNs绑定最多16项严格校验结果，返回structuredClone防调用方污染；写盘改紧凑JSON，更新/删除清缓存。详情GET带private/no-cache ETag与Server-Timing；`?view=market-review`仅返回跨店容量摘要。`market-review.ts`提供同口径比较与实际自然订单反推份额，`market-review-panel`负责预览及显式采用、不重写销量；主体可选pickupDestinationId绑定已核对入口。

- `forecast-snapshot.ts#compactForecast` 将旧12月完整分配转换为一次性 `demandSnapshot` 主体/有效距离与每月 `demandWeights`；仅在各月主体事实一致时转换。`store#readV5` 校验原记录后内存压缩、不读时写盘，下次正常保存落盘；`demand-flow#forecastFlow` 统一恢复旧/新快照用于财务。`jsonResponse` 异步gzip避免阻塞。当前算法指纹为evidence-v7。

- `lib/demand-flow.ts` 从 `audience-potential` 的范围内有效需求推导客群和目的地份额；地图/覆盖分析预览当前需求，财务、利润分布和需求支撑优先消费同一预测快照。旧预测无此可选字段，沿用旧口径。`schema.ts` strict 校验快照，采用接口复算并深比较。品类频次以30天营业为基准，年度需求及产能均用当月有效营业天数。

- 新生成入口统一容量模式，`market-capacity-panel`旧配置引导启用、竞店仅作经营参照；保留底层历史竞店公式供旧记录兼容。`capacity-advice#requestCapacityAdvice`按8000/16000预算最多两次，仅恢复空/截断/非法JSON，正常JSON仍严格验证，调用错误直接抛出，输出日志包含finishReason/usage/length。

- `lib/capacity-advice.ts`生成成熟期获取份额三档（sharesPercent 0–100）并严格校验、按份额×区域需求换算月单；`server/capacity-advice.ts`接收`{storeId,evidenceKey}`，readStore后检查模式/需求，模型成功后重读检查指纹，仅返回建议。ai-chat薄路由注入getWorkflowModel(pro)，包exports单独暴露server子路径。`market-capacity-panel`先保存再估算，展示份额/月单/营业日日均/依据/限制/缺失/产能提示，采用使用最新store函数式更新与指纹检查。

- `lib/market-capacity.ts`复用`audience-potential.ts`，计算范围内目标客群月需求、独立本店份额三档和未知规模敏感性；`capacityReviewKey`与`forecastBlockers`统一前后端确认门禁。
- `annual-forecast.ts#buildAnnualMonths`支持capacity及历史competitor分支，容量逐类季节化、不重复时段/竞店capture/推广加成；`forecast-utils.ts`用当前依据指纹标记过期，旧销量保留。
- `client/components/market-capacity-panel.tsx`提供旧配置主动启用、无默认份额输入、成熟期需求/单量、主体核对和竞店参考，嵌入annual-forecast-panel；`schema.ts`兼容可选profile.marketCapacity。

### 竞店采样工作区

- `lib/competitor-import.ts`：前后端图片限制（12张/单张8MB/总24MB）、完整分店名归组、来源与冲突、显式新增/更新、菜单合并纯函数。
- `lib/competitor-sample.ts`：保留旧单店解析，新增list/menu小响应解析与专用视觉提示词；`server/competitor-sample.ts`按模式识别（menu校验目标竞店），只保存来源图片不写店铺；识别器工厂可注入测试。
- `client/components/competitor-section.tsx`：紧凑竞店列表和单工作区入口；`competitor-drawer.tsx`用原生dialog+portal实现焦点/遮罩/移动端全屏；`competitor-editor.tsx`复用单店字段编辑；`competitor-import.tsx`维护图片队列、串行进度、部分失败重试、列表/菜单核对与明确提交。
- `schema.ts`增加向后兼容可选sample.sources和menuSamples，来源图上限12；菜单来源独立于店铺采样。`level-page`经`workbench#flushEditor`提交完整店铺到既有串行CAS队列，保存成功才合并店铺状态与关闭抽屉，失败保留本地草稿。

### 开店前采样与证据情景

`seasonality.ts#monthlyAudienceMix` 共享月度客群分配，供需求支撑、利润分布及 calculateSimulation 当月配送距离分布使用。`forecast-evidence-panel.tsx` 分组展示依据/缺口/假设，原文二级折叠；预测生成/采用通过宿主 `onFlushSave` 先排空自动保存队列，服务端依据指纹校验后以最新CAS写入，预测ID幂等。

`audience-assumptions.ts` 是无循环依赖的参数 schema 与默认情景；`school-affiliation.ts` 从名称/地址提取大学主名与校区（别名字典）、排除非学历机构、生成同校同校区归并建议与校区级代表点；`audience-potential.ts` 按“大学+校区”聚合学生需求（同校区只计一次）、人数/户数转换、目标年龄、频次、可服务率与路线距离生成相对需求与独立敏感性边界；`profile.audiencePotential` 可选存储用户参数。`audience.ts` 对主体模型委托潜力引擎，旧POI降级保留；前端预览参数和依据，明确采用后才改客群。

`lib/subject-evidence.ts` 定义主体规模证据与逐字正文/数字校验；`server/subject-evidence.ts` 从当前存储的选址/主体身份构造查询，复用 search-service 搜索/抓取，再由宿主注入模型提取候选。只返回候选不写规模；`subject-evidence-results.tsx` 核对后保存到 `subjects[].evidence`，只有同单位的入住户数/在校生/员工数允许明确采用规模，规划户数与年轻人口单独留为资料。主体管理分页20条、代表点真实骑行距离常驻，成员POI按需展开；黄金选址地址/成本分区折叠，高级POI表折叠分页；确认按钮常驻且重复点击不重写，保存提示消费宿主自动保存状态。

`lib/competitor-sample.ts` 定义 strict 截图草稿与列表/菜单识别契约，视觉模型字符串数值在 schema 前归一化，原文保留。当前批量入口每批最多12张、逐图串行；旧同店识别模式仍兼容，限制见 handler。来源图存媒体库，识别本身不写店铺，核对提交才保存。

`lib/forecast-evidence.ts` 筛同品类、范围内且订单口径可用的去重竞店，提供经营参照及历史竞店预测锚点。新预测以容量公式为真源，AI解释证据、不改写销量。`forecast-utils.ts#forecastEvidenceKey` 跟踪资料变化，旧预测保留但标过期。`merchant-loading.tsx` 复用橙色加载环及状态文字；`demand-subject-editor` 支持折叠/筛选/全选/批量调档。

### 配送需求 model v2（顶层仍 strict v5）

`schema.ts` 独立约束 `deliveryDemand.modelVersion:2`、主体唯一归属/同类/代表点/单位/确认正值；`delivery-demand.ts` 提供主体 create/group/ungroup/update、保守重复建议、统一主体分配、距离推导与需求支撑纯函数。旧目的地规模字段暂存迁移档案、禁止运行时消费者读取，主体 scale 是唯一真源。

`demand-subject-editor.tsx` 挂第2关搜索结果下，支持归组/拆组/代表点/规模/basis/筛选并逐步保存；`demand-support-panel.tsx` 挂第6关，按现有月订单展示客群/主体/集中度/远距离/强度，不写销量预测。`delivery-map.ts` 保留全 POI 静态点，仅代表点分配订单；利润分布复用主体分配，未确认模型不计算。独立 CLI `scripts/migrate-merchant-demand-v2.ts` 通过 demand-v2 scope 复用 `migrate-v5.ts` 安全事务，使用独立 `migrateDemandToV2` 安全投影将 stores/snapshots.input strict v5 旧需求转换为单 POI 主体，审计撤销分析确认并保留路线/偏好/坐标；不运行历史路线清空转换，目标不合法即中止。模型细则与暂留字段删除计划见 DESIGN 配送需求 v2。

从品类、选址到平台规则的 AI 外卖店数字沙盘。工具卡在 `packages/tools/registry.ts`（name 外卖开店模拟器 / icon store / accent orange）自动出现在 `/tools`；页面 `/tools/merchant-takeout`（列表）+ `/tools/merchant-takeout/[id]`（工作台）实现在 `packages/tools/merchant-takeout/client/`，ai-chat 侧仅薄委托。

- **v5 持久化结构** `packages/tools/merchant-takeout/lib/schema.ts`：strict schema 真源，导出 `merchantStoreV5Schema` / `V5MerchantStore` 与仅供生成/采用传递的 `annualForecastDraftSchema`；`types.ts` 将 `MerchantStore` 及关键子类型直接对齐 schema infer，schema 不反向 import types。draft 拒绝 `appliedAt`，已采用预测必须含 `appliedAt`；schema 负责深层 strict、引用、唯一性、占比、路线状态与顺序跨约束。`defaults.ts#createEmptyStore`、`store.ts` 和主 API 只产出/读写 v5，无在线 normalize。
- **strict 边界**：store/snapshot/report/advisor 磁盘记录全部经 `schema.ts` strict schema 读写；`server/request.ts` 统一 JSON + Zod 错误为稳定 400 details，并将四类坏盘异常脱敏映射为 500 `店铺数据损坏`；merchant-takeout 各 POST/批量 DELETE handler 使用 strict 小 schema，AI JSON 输出同样拒绝未知字段，`aiReportSchema` 唯一约束五维完整唯一与最多 3 条行动。
- **离线 v5 迁移**：`packages/tools/scripts/migrate-merchant-takeout.ts` 委托 migration-only `lib/migrate-v5.ts`；`--check` 只读且以 strict schema 判断当前版本；`--apply` 要求停服确认并持有父目录独占锁（仅确认 PID 已退出才接管 stale lock），拒绝 symlink/非普通文件，在同父目录复制 staging、校验源目录 hash 未变化、迁移 stores 与 snapshots.input、清空 reports、strict 校验 advisor 与全量数据后，仅通过 Linux `renameat2(RENAME_EXCHANGE)` 原子交换（不支持则拒绝）。交换前在父目录以原子文件 + fsync 持久化 `<root>.migration-journal.json`（来源 manifest、root/staging/backup、双 hash、phase），交换后按目录 hash 判定真实状态，旧 root 写来源 manifest 后保留为 `pre-v5-*` 备份；`--recover --dir DIR --stopped-confirm` 或重跑 apply 可恢复未完成 apply，绝不因 changed=0 跳过。`--rollback` 严格校验同父备份名称、manifest、来源 hash 与可迁移性后使用同一 journal/hash 恢复协议原子交换，再将旧 current 移为 `failed-*`；任何不确定状态保留全部目录并报恢复路径。运行时模块不 import 迁移代码。

- **领域模型** `packages/tools/merchant-takeout/lib/`：`types.ts` 对齐 strict v5 schema 推导类型，人员必须有稳定 ID；商品只存售价、包装费、物料配方与选项组，类型由 `inferProductKind` 派生。`materials.ts` 派生食材/损耗/包装成本，选项组按平均成本 × selectCount 计入；`validateProductRecipe` / `hasCompleteMenu` 检查食材、非重复引用、正数量（最多三位小数）、选项组选择数量与非空配方。schema 允许空选项组、空选项配方、零数量/选择数量等编辑草稿；完整菜单与购物篮占比 100% 属于 `game.ts` / `calculate.ts#getReportReadiness` 的通关、报告门禁。
- **持久化与计算**：`store.ts` 对店铺 strict v5 读写、UUID 路径校验、原子替换和 updatedAt CAS；`snapshots.ts`、`report-store.ts`、`advisor-store.ts` 分别存快照、报告、助手会话。`calculate.ts` 计算购物篮贡献、阶梯人工、月利润、保本量、开业资金和现金回本；`game.ts` 定义六关就绪与有效通关重校验；`report.ts` 拼确定性上下文、strict 校验五维 AI 报告；`report-dashboard.ts` 派生五维经营看板；`chart-data.ts` 仅派生图表数据。
- **参考、菜单与预测**：`reference.ts` 提供城市参考区间与低/常见/高快捷填值，经单位换算直接写业务字段；`rule-search.ts` 检索来源并返回命中字段 patch，单一配送费引用不能覆盖距离阶梯。`market-menu.ts` 分析竞店价格分位与价格接受度，采用 AI 提案时重排购物篮占比；`menu-proposal.ts` 共用配方完整度校验、拒绝不可采用提案，名称优化按稳定 ID 返回建议。`annual-forecast.ts` / `predict-sales.ts` / `seasonality.ts` 负责确定性年度预测骨架、季节与爬坡，AI 校正受限且失败回退；`audience.ts` 从 POI 推断客群。
- **配送与活动**：`delivery-demand.ts` 管理目的地、路线状态、覆盖分析与选址失效；距离分布单源为 `deliveryDemand.distanceMix`，exactSize 可存 null/0 草稿，确认分析须为正数。`delivery.ts` 按 `deliveryPricing`、`priceCharge`、`timeChargeBands` 与封顶率计费；`platform.ts` 提供平台标识、城市起步价和绍兴合同模板。活动包括折扣、满减、红包、超级吃货卡；吃货卡持久化券门槛与基础商家/平台补贴、商家加码补贴，由 `foodie-card.ts` 按档位计算。`defaults.ts` 生成无活动的空店铺；`model.ts` 声明由 ai-chat 注入的模型工厂类型。
- **API**（`packages/tools/merchant-takeout/server/`，自动受 `proxy.ts` 鉴权保护）：`route.ts`（GET 列表摘要（仅卡片字段 id/status/updatedAt/profile.name·category·city + 服务端算好的有效通关关卡 `completedLevels`，走 `lib/store.ts#listStoreSummaries`；GET ?id / PUT 成功响应经 `server/request.ts#jsonResponse` 按 `accept-encoding` 条件 gzip，自动保存回传的全量店铺不再裸发 ~1MB）/ POST 创建（`{name}` 普通创建、`{name, copyFromId}` 快速店铺：白名单复制 1/3/4/5 关、重置黄金选址与流量决战）/ GET ?id 读取 / PUT ?id 更新 / DELETE ?id 单店级联删除（店铺+报告+快照+助手会话，走 `lib/store-delete.ts#deleteStoreData`）/ DELETE body `{ids}` 批量级联删除返回 deleted/failed 明细）；`platform-rules.ts`（联网检索参考规则）；`report.ts`（生成 AI 经营报告，缺资料不调模型、模型失败降级 report=null）；`snapshots.ts`（沙盘快照读写）；`sales-prediction.ts`（销量推广预测）；`menu-proposal.ts`（AI 菜单提案：竞店热销价格带 + 现有物料 → 提案只返回不落盘，`action:"rename"` 名称优化分支支持用户自定义要求，缺食材 400、模型失败 500 稳定错误）；`advisor.ts`（开店 AI 助手：GET 持续会话 / POST `{action:"checkup"}` 空会话首次体检（非空幂等，flash 档=M4 medium 减少首字等待）或 `{message}` 对话（pro 档=M4 max，历史取最近 20 条、每轮 readStore 重建上下文、模型成功后整轮原子落盘、失败不写半条）/ DELETE 清空会话；`lib/advisor.ts` 上下文=关卡进度+report 确定性数据+价格带+竞店热销+菜单，数据不全降级不抛错，只给建议不执行修改，输出 Markdown（重点加粗/列表））；`npc-chat.ts`（路人市场访谈聊天——客群白名单防提示词注入、标签服务端派生、消息 ≤500 字且只取最近 12 轮、nearby ≤12 条，服务端 `readStore` 取可信经营数据，模型失败返回稳定中文错误）。AI 类 handler 以工厂形式导出（`createReportHandlers(getWorkflowModel)` 等），由 ai-chat 薄路由注入模型工厂。
- **前端** `packages/tools/merchant-takeout/client/components/`：`workbench` 编排地图、关卡、结算与悬浮 `store-advisor`；`level-page` 组合定位、选址、成本、人员、菜单、平台活动、流量预测编辑器（第 2 关拆成经营地址与地图 / 场地成本 / 竞店采样三个独立块，`competitor-section` 收纳竞店说明与竞店卡片），店铺列表支持批量级联删除。`material-editor` 管理物料与引用删除保护；`product-editor` 编辑固定配方/选项组，新增配方优先选未引用食材、物料耗尽禁新增，草稿可保存、完成度内联提示，AI 名称建议按 ID 采用；`menu-assistant-panel` 预览并追加 AI 菜单与购物篮；`menu-copy-panel` 从其他店铺整菜单覆盖复制（`materials.ts#applyCopiedMenu` 深拷贝并清空购物篮偏好）；`basket-editor` 支持部分占比编辑并显示单笔利润。`competitor-import.tsx` 两段式多图采样：选图/拖拽本地缩略图预览（增删/排序，≤6 张），「识别截图」一次性识别同店多图。`delivery-demand-panel` 管理目的地规模、路线与分析确认；`audience-mix-editor`、`annual-forecast-panel`、`risk-tax-editor` 组成第六关工作流。`reference-context` 以最新 store 函数式更新业务字段，`reference-field` 提供自由输入和低/常见/高快捷填值。`charts/` 使用 Recharts v3 展示年度趋势、区间与利润瀑布；`use-auto-save` 防抖、`save-queue` 串行完整 PUT 并消费服务端 updatedAt，保存中发生变化立即补存。工作台按 `?level=1..6` / `?result=1` 切换视图。
- **高德地图**（选址点选/搜索/周边 POI）：前端 Web 端 JS API，`amap-loader.ts` 动态加载，需要两个浏览器暴露的环境变量 `NEXT_PUBLIC_AMAP_JS_KEY`（Web 端 JS API key）与 `NEXT_PUBLIC_AMAP_SECURITY_CODE`（securityJsCode）。二者为 `NEXT_PUBLIC_` 前缀——**会打进客户端 bundle、公开暴露**，须在高德开放平台配置「Web 端」密钥并开启域名白名单（securityJsCode 仅用于配合域名白名单的代理校验，不能当作保密凭证）；缺 key 时选址模块降级为手动经纬度录入。服务端另有 `AMAP_MCP_KEY`（远程 streamable HTTP，与 Web 端 key 用途不同）。
- **3D 游戏经营模式 + 表单数据模式双视图**：`lib/store-scene.ts` 纯派生层 v4——按真实店铺平面图布局（前厅/后厨以隔墙分隔：出餐口传菜窗不可穿行 + 门洞唯一通道；厕所间、仓库间、堂食区、骑手等候凳；店外延伸人行道），`WALLS` 墙段数据同时驱动视觉与寻路阻挡，28×44 半米格 A*（x ±7 沿街、z -9..12.2 留在人行道；禁切角/分轴滑动）；**订单交接链路常量**（`COOK_STATIONS` 后厨四工位 → `KITCHEN_PASS` 出餐口后厨侧 → `HALL_PASS` 前厅侧 → `PACKING` 收银打包位 → `RIDER_PICKUP` 骑手取餐位）；**分区寻路图**：`buildHallBlockedCells`/`buildKitchenBlockedCells` 用 `KITCHEN_DOOR_SEAL` 封死门洞，骑手/出餐员物理上到不了后厨（测试断言不可达）；`clampWalkTarget` 点击目标钳制边界；`FACILITIES` 25 个可点击设施（已删「骑手停车」防误触），`action` 字段支持场景直交互（浇水/喂猫/落座/擦桌/开关灯）；`SIDEWALK_ROUTES` 路人动线（沿街 ±6.5 走穿）；测试 148 项（封门图不可达/交接点分区/取餐链路/边界钳制）。前端 `client/components/`：`scene-props.ts` 程序化 Q 版低多边形资产 v2（隔墙出餐口/前墙橱窗/屋顶剖切/房间/餐桌凳/工作台/流浪猫/立牌/浇水水滴，文字全 CanvasTexture）+ 开阔街景（44×10 马路双黄中线/北面河流走廊（常驻地条+草坡+河水）/行道树/灌木/花箱/6 盏路灯）；`store-scene-3d.tsx` 全屏场景引擎 v4——点哪走哪（A*，射线含墙体/屋顶遮挡判定且跳过不可见对象）+ 环绕相机（拖拽旋转/滚轮与捏合缩放/重置，WASD 相机相对）+ **视图模式**（`mt-toggle-view`：外观模式固定展示机位看完整屋顶/门头/橱窗，店内模式剖切跟随玩家）+ `simNow` 模拟时钟（页面隐藏不推进，恢复不跳变）+ 昼夜关键帧 + **订单状态机 v4**（无订单无骑手：received→cooking（冰柜取料/腌制/灶台各工位停留工作）→出餐口放餐→出餐员取餐→收银台打包→ready→骑手从收银台取袋→离场 completed 销毁；「模拟一单」`mt-simulate-order`）+ **NPC 全部 A\***（店员路由 `RouteStep`（每工位停留工作 + 封门分区图），单人店 solo 兼任后厨+出餐（穿门洞 full 图），派单按角色过滤（厨师不出餐/出餐员不进后厨），不可达时原地完成绝不穿墙）+ NPC 数量不变时保留（订单不卡死，删除时回退订单状态）+ 骑手电动车生命周期（骑车来→停车→步行进店→取袋→骑车走→车随人销毁，无常驻展示车）+ 静态设施 facilityKey 注册（v4 曾回归丢失已修复）+ 趣味互动（绿植浇水/流浪猫投喂/凳子落座/擦桌/吊灯开关，纯内存态）+ 指针捕获/pointercancel/blur 清理 + WebGL context lost 回落表单模式；`game-workbench.tsx` 游戏 HUD（店名/进度/视角重置/店铺外观⇄返回店内/数据工作台）+ 设备信息面板 v4（今日菜单独立面板列商品价目/收银打包台/接单终端实时订单统计/出餐口+模拟一单；跳转按钮读 `FACILITIES.jump` 单一真源；未配置面板的设施不弹窗）+ 表单抽屉 780px（复用 LevelPage/LevelResult/BusinessResult）+ 首次操作提示。门头招牌为发光店名（深暖底板 + emissiveMap 文字，仅店名无品类）。URL：`?view=game`（3D）/ 缺省表单模式，`?level=N`/`?result=1` 两模式通用；模式偏好、角色位置、订单动画均不落任何浏览器存储，业务数据仍走 PUT 服务端。依赖：`three` + `@types/three`（@app/tools）。
- **附近真实街区 + AI 路人聊天**（仅当前会话内存态，不持久化）：`use-neighborhood.ts` 复用浏览器高德 JS API **并行查 5 大类**临街商铺（餐饮 050000/购物 060000/生活服务 070000/医药 090000/银行 160000，10s 总超时、单组失败不影响其他，失败降级保留默认街景不伪造）；`lib/neighborhood.ts` 纯函数——`classifyKind` 按高德 type 字符串关键词细分 7 类（美发美容/医药/宠物花艺文具/零售便利等）、`selectBalancedPois` 跨类别去重 + 轮询均衡（每类优先 2 家、单类封顶 6、总数 24）、压缩映射（真实方位经纬度差×纬度余弦、sqrt 保序距离压缩到环带 R22..48、顺序角度避让最小间距、店后河流走廊 z -21.6..-9.2 不落建筑、只展示高德提供的名称/分类/地址/距离）；`lib/npc-chat.ts` 聊天校验与提示词（反编造约束）+ `npc-chat-panel.tsx` 会话侧栏（按 NPC ID 内存保留，刷新清空，免责声明）；路人 6~10 名由客群构成生成（已确认 `AudienceMix` 优先否则 POI 推断，`buildStreetNpcs` 确定性分配），沿 `SIDEWALK_ROUTES` 走穿到头直接消失、2.5~7s 后随机路线/方向再现，点击走近（`pendingNpcId` 锁定）后开聊，聊天中暂停关闭恢复；可走区沿街 x ±6.9、z ≤12.2（不上马路）。门头为自适应真实店名（单行→两行→缩字号→极端长名截断，第二行类型小字，距离/地址在悬停），商铺按类型有视觉标识（雨棚配色/理发转灯/绿色十字/ATM 牌/门口小花）。模型走 `getWorkflowModel("flash")`（minimax 经 `injectReasoningSplit` 注入 M4 adaptive+effort+思考分离，防思考内容混入回复文本）。

## 工作流系统

### 设计理念

模板驱动的工作流引擎：`template.json` 声明参数表单 + 步骤序列，引擎按步执行。与 AI Chat 解耦——独立 CLI 子进程 + stdout 纯 JSON 契约通信，前端只负责收集参数、驱动步骤、展示进度。

### 执行链路

```
/workflow（主页：类型卡片）
  → /workflow/type/[templateId]（类型页：该类型执行记录 + 直接创建 + comic 专属资产库）
  → POST /api/workflows/execute
  → catch-all 委托 @app/workflows/http → dispatcher 匹配 actions.json
  → spawn node cli.js start '{"template":..,"params":..}'
  → 返回 executionId
  → 逐步 spawn cli.js next（单步执行，每步返回 preview）
  → 执行状态持久化到 data/workflows/tasks/<executionId>/
  → 日志写到 logs/workflows/
```

### CLI 子命令

`start`（创建执行）/ `run`（一次跑完）/ `next`（单步）/ `get` / `list` / `delete` / `templates`（模板列表）/ `retry`（组合：重置+执行；`force=true` 表示主动重新生成——经 `{retryForce}` 变量下发步骤 bypass 产物缓存，普通补跑继续复用已生成产物）/ `skip` / `auto`（detached 后台跑完）/ `tweak-auto`（微调全流程编排）/ `switch-version`（按模板分发）。

### 引擎与模板边界

- `engine.js`：纯模板无关的步骤编排（创建/逐步/重试/跳过/终态），**无 video 概念**；级联守卫（v0.11.62）：`runAllSteps` 遇步骤 warning/failed 即停（停靠人工重试，不空变量级联下游），`runNextStep` 在上游存在「warning 且无 output」步骤时拒绝推进（warning-with-output 部分成功可推进；显式 skip 为用户主动通道）
- 脚本微调等模板概念在各自 `templates/<t>/lib/`（comic 的 tweak.js；vibe-video v1 无 tweak）
- **模板不 import engine.js**；cli 是子进程组合层，按 `state.template` 动态分发模板能力模块（如 `templates/<t>/lib/tweak.js`）
- 引擎支持步骤声明 `awaitInput: true`：完成且非末步时停靠 `status="awaiting_input"`，`next`/`auto` 拒绝越权推进，由模板动作重臂步骤后恢复（person-research 的 select/continue 在用）；模板列表扫描跳过无 `template.json` 的目录（纯文档目录不炸列表）
- `lib/state.js` / `lib/skip-when.js` 是 engine 与模板共用的基础设施

### 步骤类型

| 类型 | 说明 |
|---|---|
| `ai` | AI 生成（LLM 调用） |
| `script` | 跑脚本 |
| `tool` | 调用模板内 `lib/` 的纯函数 |

### 模板

> 每个 `template.json` 可选 `available`（boolean，缺省视为可用）：工作流列表页据此显示「可用 / 不可用」徽章，不可用卡片加虚线边 + 灰图标标识，但仍可点击。

- `templates/vibe-video/`：知识视频生成（v0.11.64，取代已删除的 video-generation/tech-video——v0.11.60-63 的卡片风+GSAP 路线因「LLM 幻觉引擎 API→时间线中断→黑屏」的架构性癌症被废弃）：**双语字幕分镜**（storyboard 步骤，beats 携 zh/en/章节/呈现动作/note 出处，awaitInput 停靠，StoryboardPanel 确认/反馈重生成）；**骨架填充生成**（html 步骤：数据表零 LLM 确定性组装 + 章节场景函数每章一调用分批[缓存按 主题+画幅 隔离、retryForce 失效] + 组装 + **puppeteer 冒烟校验**——加载页面跑采样时刻，幻觉 API/坏代码在渲染前被拦）；**逐帧渲染**（render 步骤：puppeteer `window.__RENDER_MODE__` + `render(t)` 纯时间函数逐帧截图 → ffmpeg stdin 管道直写 MP4，无 PNG 序列落盘，1.6G 服务器友好）；**质量门**（quality-check：16 帧拼图 + beats 关键拍原尺寸静帧 + vision 问题帧补抽，vision 失败降级）。skeleton.html 内置双主题（Vibe 深空金 / 糖果 Neo-Brutalism）× 双画幅（横/竖，创建时选择）五区布局 + 母题库（drawCard/drawSeal/rollNumber/drawGauge/drawClothesline 主题参数化）+ 本地字体；场景函数契约 lint 禁 Math.random/Date/定时器/硬编码色与画幅。iframe 实时预览（骨架自带 rAF 播放循环）。v1 无 tweak/BGM/TTS（后续路线）
- `templates/comic-generation/`：漫画生成（故事→AI 分镜→每个 `sceneId` 生成无文字/无气泡锚点→逐页生成漫画图；`sceneId/scenePrompt` + 独立锚点锁连续场景且不继承成品页气泡；角色参考图锁人物一致性 + 风格库锁画风；分镜支持可选旁白 `narration`（灰底方框置顶）；每页生成后 `verifyPage` vision 质检气泡文字/尾巴指向、不通过带反馈重试一次；微调支持 AI 编辑或上传/粘贴图片直接替换指定页）
- `templates/floorplan-remodel/`：户型改造（v6：几何换源——`parse` 由 `extract-walls.js` CV 像素提取轴对齐墙段（黑墙 mask→厚度滤波游程→共线合并[门洞断口同墙]→交点吸附→薄线剔除；墨量越界/墙段<6 回退 vision 墙），vision 降为语义层（房间 bbox/名称、dims、wetRooms、adjacency）+ `detectOpenings` 门窗像素检测 + `pickEntryDoor` + 墙厚定承重；`generate` 输出符号锚点（`anchors.js`：{wall,t}/{room,edge,t} → 确定性解析像素，治 LLM 像素 hallucinate；newRooms 用 {room,rel} 相对框），承重硬校验+可拆白名单+面积/邻湿区校验不变；双渲染：SVG 叠原图 + `render-md.js` MD 派生视图（ASCII 户型画+表格，execution 页 mdFiles 链接，聊天 AI 可读上下文）；可选参数 `areaM2` 在图无尺寸标注时按外围 extent 兜底比例尺（`mmPerPxFromArea`）；创建页 checkbox 多选 + floorplan 上传 + title；v4：确认底图硬门槛；v5：确认预览叠原图+ID 芯片，确认后作废 plans 强制重生成（含 plan-*.md）；v6：确认面板彩色徽章+列表↔图交互高亮、方案图去胶囊/新墙轴对齐；v7：rules.json 五段知识库（patterns/constructionNotes/hardRules）+ newRooms 围合真源自动补墙 + 围合/孤儿化/硬下限校验 + 无 source 老识别黄条防呆；v8：四视图交付——`render-arch.js` 产出原始建筑图（`structure-arch.svg` 干净矢量+尺寸标注链）与平面布置图（`layout-original.svg`/`layout-pN.svg` 全屋家具俯视图元库），`generate-render.js` 产出效果图（`render-pN.png` 人视点）+俯视平面图（`birdview-pN.png` 鸟瞰，以布置图 SVG 栅格化 PNG 作 `image_url` 图生图参考）；`anchors.js` `resolveFurniture` 家具 rel→像素；`generate` LLM 扩 `furniture` 输出、原户型现状布置单独轻量 LLM；参数 `style`（11 种装修风格）注入渲染 prompt；渲染幂等复用+失败降级（写 error 字段不废方案）；execution 页 `FloorplanGallery` 原户型卡+每方案卡；v9：效果图多视角——`generate-render.js` 按房间类型选 3 视角（客餐厅/主卧/厨卫，缺则回退最大房/卫生间）产出 `render-pN-{living,master,wet}.png`，各视角独立 prompt（家具清单+风格+面积）；`classifyGap` 判窗阈值 1 点→≥3 点命中（治入户门细门扇线误判窗）+ 入户门下拉框列全部开口可翻转类型；v10：鸟瞰改确定性——`render-birdview.js` 纯代码渲染 `birdview-pN.svg`（地面色+墙厚+门窗+家具投影/高光，100% 贴合数据），替代 AI 鸟瞰图生图；效果图单图微调——`lib/tweak.js`（AI 图生图局部改/上传替换，复用 engine tweak-auto 编排，`tweak:true`）+ `FloorplanGallery` 微调入口；v11：确定性 3D 查看器——`scene-3d.js` 派生 `scene-original.json`/`scene-pN.json`（拆墙剔除/新墙入列/门窗保关联/家具 bbox/比例尺），前端 `floorplan-viewer` 用原生 Three.js 俯视轴测渲染（墙按开口切段、程序化家具、11 风格配色），替换旧 `FloorplanGallery`：原户型/方案共用镜头切换、2D 降级、效果图缩略带、桌面横排+移动端信息抽屉；v12：全屏设计工作室——独立路由 `workflow/execution/[id]/design`（(main) 外 h-dvh 铺满，复用 floorplan-viewer + 内置 AI 微调对话框），generate 完成自动跳转一次；删除 `render-md.js`、`structure.md`/plan-pN.md、`structure-arch.svg`/plan-pN.svg、`quality.json` 死产物，generate 输出收敛为 {layoutOriginal, sceneOriginal, renderings, output}）
- `templates/person-research/`：人物公开信息研究（V1，2026-10-28）：姓名+可选线索（手机号仅作公开页面匹配线索，normalizePhone 校验后存 `private.json` 与报告隔离，`redactPhone` 全量脱敏落盘）→ 多查询并发搜索 + URL 归一去重 + 域名分级（A 政府/B 媒体/C 平台/D 论坛）+ 同域名抓取限额 → LLM 聚类候选（同名消歧）+ 抽取主张（quote 逐字摘录软校验）→ `awaiting_input` 停靠，人工选定/排除/补充 → 多轮定向研究（意图 LLM 生成查询；证据归并：独立域名≥2 升 supported、冲突主张双向引用）→ 版本化 Markdown 报告（`[S#]` 引用校验剔除+重试、无主张走模板分支）。3 个 custom 动作（select/continue/report）经 http.js 注册；前端 execution 页 `PersonResearchPanel`（候选卡/证据/轮次/报告/继续输入框，创建后自动触发 discovery）。设计路线见模板目录 PLAN.md

### 资产库（工作流级通用）

角色参考图 / 风格是**跨执行复用的持久资产**，独立于单次执行，存放于 `data/workflows/assets/`：

```
data/workflows/
  tasks/<executionId>/           # 执行记录（state.json + pages/ + comic 的 anchors/）
  assets/
    characters/<id>.png/.json    # 角色参考图（图片 + 名称/描述/时间）
    styles/<id>.json             # 风格（名称/描述/时间，纯文本）
```

- 资产 handler 在 `workflows/lib/assets.js`（custom 原语，被 webpack 打包，`process.cwd()` 定位）
- 角色参考图是「生成预览 → 人工判断 → 填名保存」两步式；风格手动创建
- 图片文件经 `GET /assets/characters/*`（stream 原语，`dir` 字段自定义指向 assets/characters）
- comic 模板用 `characterRef` / `styleId` 参数引用资产；`generate-pages` 读资产文件 + base64 作 `subject_reference`

## 定时任务系统

### 设计理念

定时任务与 AI Chat 解耦：scheduler 是独立常驻进程，任务代码是纯 Node.js 脚本，不依赖 Next.js。

### 架构

```
用户操作                        AI Chat 进程
  │                                │
  ├─ /schedule 页面               │
  │   ├─ 查看任务列表（GET /api/tasks）     │
  │   ├─ 立即执行（POST /api/tasks）       │
  │   └─ 仪表盘页（GET /ai/tasks/<name>，免登录）│
  │                                │
  └─ 手动重启                       │
       │                           │
       ▼                           │
  scheduler 进程（常驻）            │
  ├─ 扫描 packages/tasks/tasks/*/task.json │
  ├─ node-cron 注册每个 cron 表达式        │
  └─ 触发时 → import task → run() → 写日志 │
                                    │
  logs/tasks/tasks-YYYY-MM-DD.log   │
  data/tasks/<name>/index.json      │
  data/tasks/<name>/.lock           │
```

### 目录结构

```
packages/tasks/
├── package.json                   # @app/tasks workspace 包
├── scheduler.js                   # 常驻调度进程（日志复用 @app/shared/logger.js）
├── run-task.js                    # 手动触发入口（npm run tasks:run，复用同一日志）
├── actions.json                   # HTTP 动作声明（list/run/edit/dashboard）
├── http.js                        # 能力 HTTP 入口（ai-chat catch-all 委托）
├── lib/handlers.js                # 动作 handler（列表/执行/编辑/仪表盘）
└── tasks/                         # 任务目录（每任务一个子目录）
    └── <task-name>/
        ├── task.json              # { name, description, cron, enabled, html? }
        └── index.js               # export async function run()
```

### 任务约定

- 每个任务一个目录，`task.json` 自描述元信息
- `index.js` 必须 `export async function run()`，scheduler 负责 try/catch + 日志
- 仪表盘必须用原生 HTML/CSS/JS（允许 CDN），禁止 React/Vue/构建工具
- 任务执行互斥：同一任务不允许重叠执行（`.lock` 文件）
- 状态追踪：`data/tasks/<name>/index.json` 记录 lastRun/lastStatus/lastError
- 日志隔离：cron 与手动触发（`run-task.js`）写 `logs/tasks/tasks-YYYY-MM-DD.log`；HTTP「立即执行」写 `logs/tasks/<name>.log`

### 日志结构

```
logs/
├── app/                           # 应用日志（ai-chat + MCP + client-log，追加写/时间正序）
│   └── app-YYYY-MM-DD.log
├── workflows/                     # 工作流日志（按日，含执行 id 前缀）
│   └── workflows-YYYY-MM-DD.log
├── services/                      # 搜索子服务日志（search-service + searxng）
│   └── services-YYYY-MM-DD.log
└── tasks/                         # 任务日志
    ├── tasks-YYYY-MM-DD.log       # cron + 手动触发（按日）
    └── <task-name>.log            # HTTP「立即执行」（每任务一个）
```

> `logs/app/app-*.log` 由 ai-chat（NEXT logger）、MCP 子进程、`/api/client-log` 三方共享，统一**追加写（时间正序）**；读取方（`/api/logs`、`scripts/log.sh`）取尾部再反转展示。禁止「读整文件 → 前插 → 重写」（多进程会互相覆盖）。`createDateLogger`（workflows/tasks/services）仍是每 item 独立文件 + 倒序。

> **日志页**：侧栏「日志」→ `(main)/logs`。`/api/logs` 三种形态：`?list=1` 列分组文件、`?group&file&tail=N` 取尾部行（≤2000）、`?group&file&download=1` 附件流式下载；分组 app/tasks/services/workflows/backup，路径白名单防穿越。原 right-panel 的临时「运行日志」块已移除（集中到日志页）。

## 贝壳房源跟踪（beike-houses 任务）

2026-12-23起25小区不限户型：fetcher使用纯`c<ID>/`入口，独立预算不变；页面单一房源观察区块。config中minRooms=0使旧数据恢复/过滤路径保持同一不限户型口径；旧户型规则历史快照不作新基线。

恢复按钮位于采集抽屉：受Next全局登录保护的`GET/POST /api/tasks/beike-control`由`tasks/beike-houses/control/handler.js`处理，`store.js`提供单槽指令存储（data/beike-control/command.json、独占锁、原子写）。POST同源校验，仅接受resume，10分钟过期、2分钟冷却、pending/running不重复投递。Mac `control/worker.js`经已有SSH调用服务器`control/cli.js claim/ack`，校验白名单/ID/期限后调用run(resume)，持久化执行意图与回执防重复；running不自动接管，崩溃状态未知需人工检查。`control/install.sh`安装每分钟LaunchAgent，不开放Mac端口、不传Cookie。恢复后独立发布页面，不进行采集；公开页未登录仅可看静态内容，控制API仍401。

浏览器提醒复用 `tasks/daily-reminder-am/extension/`（“开盛任务提醒”1.2）：MV3 alarms每5分钟fetch服务器公开dashboard的内嵌JSON `pause`，不访问贝壳；notification成功后storage.local保存事件at+code去重，点击打开页面。popup显示检查时间/暂停/通知失败。Chrome关闭时不工作，启动后检查最新已发布事件；上传失败时依赖Mac原生通知。金融学习/复盘扩展时钟已移除，daily-reminder-am运行配置禁用。扩展需手动加载/更新，修改仓库不等于浏览器已生效。

`verify.js`实现手动单小区验证，index CLI `--verify [名称或ID]`调用；复用fetcher单请求预算、run-lock及原子进度存储。暂停确认参数不恢复自动队列，失败独立记录、不覆盖旧成功结果；页面单列verification，区别于旧采集失败与全局暂停。验证仅Mac命令入口，无服务器远程控制通道。

`cookies.js`负责v2 Cookie jar校验/目标URL选择，保留域路径不同的同名项，拒绝旧格式和适用分区Cookie。export-cookies经CDP取得完整属性并原子替换0600本地文件；不发网站验证请求。文件含登录凭据，不进入日志/版本控制。

`packages/tasks/tasks/beike-houses/`：25个用户指定小区ID定向观察，取消板块扫描。默认≤99万；悦隽府/中天观樾诚品/宝龙世家(越城区)≤75万，星尚·悦湖苑≤105万；一般三室+，御景华庭三期及四/五期南北区允许二室。五个重点（金地·蘭悦、星尚·悦湖苑、凤鸣湾、天樾东府、樾芯城）优先，其他按配置顺序。公开仪表盘 `/ai/tasks/beike-houses`。

- **调度与运行限制**：Mac LaunchAgent `com.xiaoshengkai.beike-houses`，工作日北京时间10:00–21:30每半小时触发、22:00汇总。`collection.js`窗口校验容许延迟五分钟，错过不追赶；每窗口最多2小区，每小区每天最多2次尝试（仅网络/5xx重试），单日最多60次实际HTTP请求、请求间隔至少30秒。`run-lock.js`独占创建PID锁，活进程不按时间接管，finally只释放自己的锁。HTTP handler及任务入口在非Mac拒绝执行。安装脚本要求本机UTC+8、普通用户gui域，日志走统一tasks日文件。
- **持久化链路**：`progress/YYYY-MM-DD.json`记录窗口占用、结果及实际请求预算（每次请求前写入）；`pause.json`跨日保留暂停原因；`store.js`原子写进度/快照/registry/status。每窗口发布进度快照、20点标记final，`snapshots/YYYY-MM-DD.json`与`current.json`包含rulesKey/逐小区完整性/实际采集时间。上传失败只需`--publish-only`，不重抓；次工作日会补做上一未final快照汇总，不请求历史日期。registry仅记录当天真实观察，未更新范围不标下架。快照保留90天。
- **双通道 + 自动降级**（fetcher）：主通道 node fetch（请求头拟浏览器化）；**任何失败**（fetch failed/CAPTCHA/5xx）→ 降级浏览器通道（browser-ipc.js 走 browser-harness 守护进程 IPC，socket 缺失自动拉起守护进程）并整体切通道；失败日志带 undici err.cause 链
- **错误与完整性**：单一Node HTTP通道，无浏览器兜底、无递归拆分、无详情批量请求。CAPTCHA/安全验证/403/429/登录失效/无Cookie立即暂停全局、发一次本机通知；429保留Retry-After，人工`--resume`也不能早于该时间。`--resume`只解除暂停、不立即抓取。未知页面不得当零房源；满页、混入推荐、显示总数大于解析结果时标partial，旧房源和真实日期保留。范围规则变化重建基线；只有两日相同规则且均完整的小区才比较，消失仅称“未检出”，不称成交。
- **展示和会话**：逐小区显示预算、完整性、本次/沿用数据时间；逐房源显示观察时间，重点优先、区内按价升序。周末不采，周一比较最近工作日并显示日期。Cookie仅Mac本地，`export-cookies.js`只经browser-harness导出已登录会话，无网站自检请求、不自动解除暂停；新增详情不自动核验，页面明确列表归属限制，不能承诺定向列表排除所有混挂。
- **原方案** beike-ai-platform CLI 已弃用（平台凭证签发故障，Issues #2~#15）

## MCP 系统

统一 MCP 服务器（`packages/mcp/`，stdio 协议），由 ai-chat 的 `lib/mcp-client.ts` spawn `node ../mcp/index.js` 拉起，进程内 `shared/llm` 每次调用 fresh-read 配置（改配置无需重建客户端）。客户端单例缓存 Promise，子进程死亡后由 `loadMcpTools` 调 `resetMCPClient()` 重连。

**第三方 MCP（远程 streamable HTTP）**：`mcp-client.ts` 另持高德地图客户端（`StreamableHTTPClientTransport` → `https://mcp.amap.com/mcp?key=AMAP_MCP_KEY`，key 在根 `.env`），`getAmapMCPClient`/`resetAmapMCPClient` 与本地客户端同款单例/自愈。`route.ts` `loadMcpTools` 拆 `loadLocalMcpTools`（原有重试）+ `loadAmapMcpTools`（失败返回空对象，不拖垮本地工具），合并返回；高德工具只读、对三模式开放。新增三方 MCP 时在此加客户端并在 `loadMcpTools` 合并。

```
packages/mcp/
├── index.js                 # 统一入口（注册全部工具模块）
├── lib/
│   ├── env.js               # 环境变量
│   ├── logger-setup.js      # MCP 日志初始化（首个 import，提前拦截 console，禁止污染 stdout）
│   ├── chroma.js            # Chroma 客户端（network.json + providers.json 配置）
│   └── task-state.js        # 异步任务状态（图片/图表等长任务）
└── tools/
    ├── skill/               # 1 tool：loadSkill（扫描 packages/skills）
    ├── exec/                # 1 tool：Shell 命令执行（项目根 + skills/ 目录）
    ├── search/              # 5 tools：searchWeb / scrapeWebPage / mapWebsite / crawlWebsite / parseDocument
    ├── file/                # 10 tools：文件读写（相对路径基于项目根）
    ├── chroma/              # 5 tools：知识库增删查
    ├── media/               # 5 tools：generateImage / generateImageFromImage / checkImageProgress / generateMusic / checkMusicProgress
    ├── diagram/             # 2 tools：generateDiagram / checkDiagramProgress（Mermaid/D2）
    ├── xiaohongshu/         # 4 tools：小红书笔记生成/修稿/导出/进度；finance 两阶段策划→正文，note-utils 负责候选评分/状态摘要/导出转换。任务状态存 data/xhs-tasks/<id>（跨重启），导出到 data/exports/<id>（浏览器经 /api/exports/<id> 打 zip 下载，7 天清理）
    ├── document/            # 2 tools：convertDocument / convertDocumentBatch（Pandoc→PDF/Word）
    ├── yapi/                # 1 tool：yapiApi（YApi 接口页 URL + 项目 token → 原始 JSON / TS 类型定义；schema-to-ts 纯转换器）
    └── todo/                # 6 tools（暂未注册）
```

共 36 个已注册工具。skill / exec 与 `packages/skills/` 联动：AI 在 system prompt 看到 `<available_skills>` 列表，按需 `loadSkill` 加载，用 `exec` 运行 skill 内脚本。

## 搜索服务系统

`packages/services/search/` 是独立常驻 Node 服务（非 npm workspace 包），提供联网搜索与网页抓取能力（Firecrawl Cloud 主搜/抓取 + 本地 SearXNG 兜底），MCP 的 search 模块薄适配调用。

```
packages/services/search/
├── service.json          # 服务监控清单（search-service + searxng）
├── server.js             # Node HTTP 服务（/search /scrape /map /crawl /parse /health /ready；SEARCH_SERVICE_PORT env 覆盖端口）
├── lib/
│   ├── searxng.js        # 调本地 SearXNG JSON API（类别→引擎映射）
│   ├── firecrawl.js      # 调 Firecrawl Cloud（search/scrape/map/crawl/parse，crawl 内部轮询）
│   └── search.js         # 编排：strategy 路由（auto/primary/expand）+ cleanResults 通用清洗（垃圾过滤/URL 去重并引擎/标题去重/sourceDomain）+ 限额；响应含 cleaning 统计
├── searxng/              # 本地 SearXNG Python 子服务（start.sh: clone→venv→install→run）
│   ├── settings.yml      # 启用 baidu/sogou/bing 系列引擎 + json 输出；无用默认引擎 inactive 掉
│   ├── limiter.toml      # 空 limiter 配置（消除 missing config 警告，用内置 schema 默认值）
│   └── start.sh          # host/port 从 config/network.json 读取（SEARXNG_PORT/BIND_ADDRESS 覆盖）
└── test/                 # normalize + cleanResults 单元测试 + live 真实集成测试
```

### searchWeb 类别映射

| category | 主搜 | 兜底(SearXNG) | 抓正文 |
|---|---|---|---|
| general | Firecrawl web | baidu / sogou / bing | ✅ 前 3 条 |
| images | Firecrawl images | baidu images / sogou images / bing images | ❌ |
| videos | — | sogou videos / bing videos | ❌ |
| news | Firecrawl news | bing news | ✅ 前 3 条 |
| wechat | — | sogou wechat | ❌ |

Firecrawl 主搜仅限 page=1（无分页），2 credits/次；timeRange→tbs(qdr:d/m/y)，language 忽略。背景：本机 SearXNG 抓取式引擎高频 CAPTCHA 且被挂起 1h、bing 恒 0 结果，故降为兜底。

### Firecrawl 工具

- `searchWeb`（主搜）：POST /v2/search → data.{web,news,images} 拍平
- `scrapeWebPage`：POST /v2/scrape → Markdown
- `mapWebsite`：POST /v2/map → 站点 URL 列表
- `crawlWebsite`：POST /v2/crawl + GET status（内部轮询，≤20 页）
- `parseDocument`：POST /v2/scrape + parsers:["pdf"]（仅 PDF）

- 端口：`config/network.json` 的 `hosts.local`(127.0.0.1) + `ports.searxng`(8080) / `ports.searchService`(8090)
- Firecrawl key：根 `.env` 的 `FIRECRAWL_API_KEY`
- 搜索失败语义：主搜+兜底均失败才报错（`search_failed: firecrawl(…) | searxng(…)`）；主搜失败已兜底或部分引擎失败返回 `degraded=true`；响应含 `provider`(firecrawl/searxng)
- 正文抓取失败不丢弃搜索结果（`contentFetched=false` + `contentError`）

## 聊天上下文（多轮）

`POST /api/chat` 把前端 `useChat` 的 `UIMessage[]` 经 `api/chat/to-model-messages.ts` 转成 AI SDK `ModelMessage[]`。**全量保留、不截断**：`text`/`file` + assistant 的 `reasoning`（provider 发为 `reasoning_content`）+ `tool-call`（发为 `tool_calls`）+ 紧随的 `role:'tool'` 消息（工具结果）。这是 MiniMax 多轮 Function Call 的硬要求（保持思维链连续），也是 deepseek 等多轮工具对话准确的前提；缺了就会出现「追问瞎猜」。未完成态（input-streaming/available）工具跳过以免悬空 tool-call。上下文过长用「压缩」功能（`/api/chat/compress`）治理，**不在转换层截断**。自写转换器（非 `convertToModelMessages`）以保留 `file.data`。

## 内网出口（corp egress）

公网云服务器无法访问公司内网（如 `yapi.cai-inc.com`）。Mac 在内网侧，跑一个常驻隧道服务把**本机 SOCKS5 出口**经反向 SSH 暴露到服务器；服务器侧的出口层按**域名白名单**决定请求走隧道还是直连——单点判断，MCP / 各处 `fetch` 自动受益。

```
Mac（公司内网）                              云服务器
corp-egress 服务                             @app/shared/egress.js
  ├─ 本机 SOCKS5 :11080  ◀──── ssh -R ────▶  127.0.0.1:11080（隧道入口）
  └─ ssh -N -R 127.0.0.1:11080:127.0.0.1:11080 root@server
                                             installEgress() 补丁 globalThis.fetch
                                               └─ host ∈ 白名单 → SOCKS；否则直连
```

- 隧道服务 `packages/services/corp-egress/`（`runner.js` + `socks-server.js`）：本机起**真正从本机出网**的 SOCKS5（`ssh -D` 出口在服务器侧、方向相反，故自实现最小 SOCKS5），再 `ssh -R` 反投；keepalive 重连 + `/health`。由本地 ai-chat 服务监控启停（`service.json` 标 `optional`，见「服务监控系统」）。启动前做**内网可达探针**（TCP `yapi.cai-inc.com:443`，3s，`CORP_PROBE_HOST` 可覆盖）：不通=本机不在内网 → 拒绝启动（挡掉在云服务器上误启动抢端口）。`process.title=corp-egress-runner`，stop 用 `pkill -f corp-egress-runner` 精确匹配（否则 `node runner.js` 的老进程杀不掉、端口僵尸）。
- 出口层 `@app/shared/egress.js`：`readEgressConfig()` fresh 读 `data/settings/egress.json`；`isCorpHost()`（精确 / `.后缀` / CIDR）；`egressFetch()` / `installEgress()`。corp 路径统一用 npm `undici`（与 Agent 同版本，避免与 Node 内建 fetch 的 undici 跨版本冲突）+ `socks` 自定义 `Agent.connect` → SOCKS → TLS。
- 挂载：ai-chat `instrumentation.ts` + MCP `index.js` 启动时 `installEgress()`。
- 配置/UI：设置页「网络出口」tab（开关 + 白名单增删改 + proxy + 连通性测试）；API `/api/settings/egress`(+`/test`)。
- 端口：`config/network.json` 的 `corpSocks`(11080) / `corpHealth`(11081)。
- **边界**：仅当 Mac 开机 + 公司网 + 隧道服务在线时生效（云服务器进内网只能借内网机器）；`workflows`/`tasks` 是独立子进程，不继承补丁（将来需内网时各自 `installEgress()`）。

## 生产发布

`scripts/deploy.sh` 要求干净 master，推送后通过服务器 pull（超时则 bundle）送达版本，启动 prod 并轮询状态。`scripts/prod.sh` 在 `.next-prod-staging` 隔离构建（10分钟超时），保留旧运行目录；启动校验 `/api/version` 的运行 revision，新版启动失败恢复上一构建。状态缺失、非零或 revision 不符均判失败，公网鉴权冒烟不能代替新版本证明。

## 登录鉴权

公网部署（云服务器直连；已移除本机自动 tailscale funnel）下的单密码鉴权，全部收口在 ai-chat 的 `src/proxy.ts`（Next 16 proxy，middleware 继任者，Node runtime）：

```
浏览器 → 公网IP:4321 → proxy.cjs(0.0.0.0:4321) → next-server(:4567, 仅回环)
（其余服务 chroma/searxng/search 恒回环）
                                                      └── proxy.ts 鉴权卡口（页面+API 全量）
```

- **模型**：单人应用，无用户名；生效密码 = `data/auth.json` 的 passwordHash（settings 页改密写入，gitignored）优先，根 `.env` `AUTH_PASSWORD` 兜底。
- **token**：`过期时间.密码指纹8位.HMAC-SHA256(AUTH_SECRET)`，Cookie `ai_session`（httpOnly / SameSite=Lax / prod Secure / 30 天）。指纹掺入 → 改密后所有旧会话立即失效。
- **卡口规则**（proxy.ts）：放行 `/login`、`/api/auth/*`（自带密码验证）、`/tasks/*`（任务仪表盘公开页——非敏感数据，分享用）、`/m/*`（公开媒体服务——token 不可猜测的分享资产）、字体豁免路径（MCP document 工具经 Chrome 取 `/api/uploads/NotoSansCJKsc-Regular.otf`，字体加载带不了 Cookie，开源字体无泄漏风险）、`_next/*` 静态资源；未登录页面 307→login、API 401。
- **博客访问控制**（proxy.cjs）：博客 `site/` 默认全公开；`data/settings/auth-paths.json` 的 `protected` 列表（路径前缀，如 `/life/`）命中 → 校验 `ai_session` Cookie，无效 `302 → /ai/login?next=<原路径>`（登录页读 `next` 回跳原页）。设置页「安全」tab「访问控制」区块增删（API `/api/settings/auth-paths`，仿 egress）。App 侧 /ai 仍由 proxy.ts 硬编码 fail-closed，不可配置。
- **fail-closed**：`AUTH_PASSWORD` 未配置时生产全拒（login 接口报 `auth_not_configured`）、dev 放行。
- **防爆破**：login 与 change-password 共用内存计数，同 IP 连错 `AUTH_MAX_FAILS`(5) 次锁 `AUTH_LOCK_SECS`(600) 秒；重启进程清零。
- **matcher 坑**：basePath 根路径 `/ai`（裸路径，无尾斜杠）只有 isRoot matcher `'/'` 能覆盖，普通 `'/((?!_next...).*)'` 前缀化后要求子路径，`/ai` 会被静态缓存直出绕过鉴权（Next 16 实测）。故 matcher = `['/', '/((?!_next/static|_next/image|favicon.ico).*)']`。
- **绑定收紧**：next-server 与内部服务恒绑 127.0.0.1；proxy.cjs 生产经 `PROXY_BIND=0.0.0.0` 放开单口对外（deploy/prod 自动带），dev 默认回环（未配密码时鉴权放行，不暴露局域网）。
- **Cookie Secure 自动探测**：`x-forwarded-proto || nextUrl.protocol === https`——裸 IP HTTP 部署自动降级（否则浏览器拒发 Cookie），反向代理 TLS 下自动恢复 Secure。
- **安全响应头**（next.config.ts headers()）：nosniff / X-Frame-Options DENY / Referrer-Policy / HSTS；CSP 跳过（与 Next 内联脚本冲突）。

涉及文件：`packages/shared/auth.js`（+ test/auth.test.js）、`ai-chat src/proxy.ts`、`api/auth/{login,logout,change-password}/route.ts`、`app/login/page.tsx`、settings 页「密码管理 + 访问控制」区块、`api/settings/auth-paths`、`scripts/proxy.cjs`、`scripts/{prod,dev}.sh`、根 `.env`（AUTH_*）。

## 服务监控系统

设置页独立服务监控：以 `packages/services/*/service.json` 为唯一真相源，`ai-chat` 的 `lib/services/manager.ts` 扫描清单、执行启停命令、探测 HTTP 健康检查，设置页轮询展示并下发启动/重启/关闭。

```
packages/services/*/service.json      # 清单（services 数组，一目录可多进程）
  ├── id / name / description / cwd
  ├── start / stop                    # 命令数组，直接 spawn（不走 shell）
  ├── health: { type: "http", url }   # 健康检查 URL
  └── optional?                        # 可选服务（如仅特定主机有意义的 corp-egress）：未运行不算异常，UI 标「可选」badge

ai-chat/src/lib/services/manager.ts   # 清单扫描 + 启停 + 健康检查（状态机）
ai-chat/src/app/api/services/route.ts             # GET /api/services
ai-chat/src/app/api/services/[id]/[action]/route.ts  # POST start/restart/stop
ai-chat/src/app/settings/page.tsx     # 服务监控面板（5s 轮询）
```

- **状态模型**：`running`（健康检查通过）/ `starting`（启动中，60s 超时回退 `stopped`）/ `stopped` / `unknown`（无健康检查）。不做 PID/进程树探测。
- **重启语义**：重启 = 停止 + 启动组合（清单只声明 `start`/`stop`）；停止对 pkill 无匹配进程（exit 1）容忍。
- **进程生命周期**：启动 detached + `spawn` 事件 resolve（避免吞掉 ENOENT）；停止同步等待 exit code。
- **安全边界**：`action` 白名单（start/restart/stop），`id` 仅用于查找仓库内清单，命令参数来自 `service.json` 而非请求输入。
- **日志**：动作触发/完成/失败/清单解析失败经 `console.log/error` 写 `logs/app/app-YYYY-MM-DD.log`（instrumentation 的 `createLogger` 包装）。健康检查与 5s 轮询不打日志。
