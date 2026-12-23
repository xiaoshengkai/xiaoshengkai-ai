# Skills

可复用领域知识模块，对标 opencode/codex 的 SKILL 机制。每个 skill 是一个**目录包**：`SKILL.md` 入口（frontmatter `name` + `description`）＋ 可选的 `references/`（手册）、`assets/`（样张/组件/素材）、`scripts/`（脚本工具）子目录。

## 设计理念

```
Skills = 知识（What）       ← 静态文件，描述"怎么做得好"
MCP    = 执行（How）        ← 工具函数，执行具体操作

两者互补：Skill 提供背景知识，MCP 工具负责执行。
```

## 架构

```mermaid
flowchart TB
  subgraph SKILLS["📚 Skills 知识库（packages/skills/）"]
    direction LR
    S1["image-styles/<br/>SKILL.md"]
    S2["blog / task / xiaohongshu-note<br/>github-gem-seeker ..."]
  end

  subgraph MCP["🔧 MCP Server（discovery）"]
    direction TB
    T1["loadSkill 工具"]
    T2["discoverSkills()<br/>扫描 skills/ 目录"]
    T3["parseFrontmatter()<br/>解析 name + description"]
    T4["readFile()<br/>读取完整 SKILL.md"]
    T1 --> T2 --> T3
    T1 --> T4
  end

  subgraph AI["🤖 AI Agent（on-demand loading）"]
    direction TB
    A1["用户需求"]
    A2["① loadSkill()<br/>获取 skill 列表"]
    A3["② 根据 description<br/>选择合适 skill"]
    A4["③ loadSkill({name})<br/>加载完整知识"]
    A5["④ 结合知识 + MCP 工具<br/>执行任务"]
    A1 --> A2 --> A3 --> A4 --> A5
  end

  SKILLS -.->|"扫描目录"| T2
  T4 -.->|"读取文件"| SKILLS
  AI -->|"MCP 协议"| MCP
```

## SKILL.md 格式

每个 skill 目录下必须有一个 `SKILL.md`，以 YAML frontmatter 开头：

```markdown
---
name: task
description: 创建定时任务（目录结构 + task.json + index.js 约定）
---

# 定时任务创建规则

## 目录约定
...
```

### Frontmatter 字段

| 字段 | 必填 | 说明 |
|------|------|------|
| `name` | ✅ | skill 名称，必须与目录名一致 |
| `description` | ✅ | 简短描述（≤1024 字符），AI 据此判断是否加载 |

## 加载流程

1. **用户提问** → AI 分析需求，判断是否需要专业领域知识
2. **无参调用** → `loadSkill()` 获取所有可用 skill 及其描述
3. **选择加载** → `loadSkill({ name: "xxx" })` 返回 SKILL.md 全文 + Base directory（绝对路径）＋ `<skill_files>` 资源文件清单
4. **注入上下文** → skill 内容作为背景知识，指导 AI 执行后续操作
5. **按需用资源/脚本** → 读手册/样张用 `readFile({ filePath: "<Base directory>/references/xxx.md" })`；build 模式跑脚本用 `exec({ command: "python3 scripts/xxx.py", workdir: "<Base directory>" })`（相对路径均以 Base directory 为基准，SKILL.md 里的 `$HD` 即指该目录）

## Token 控制

- **清单开销**：skill 列表只有 name + description，约 50 tokens/skill
- **按需加载**：完整内容只在 AI 判断需要时才加载
- **按需生效**：非相关场景零开销

## 如何新增 Skill

```
1. 在 skills/ 下新建目录: skills/<skill-name>/
2. 创建 SKILL.md，包含 frontmatter（name + description）
3. 编写领域知识内容
4. 需要资源/脚本时，在同目录建 references/（手册 md）、assets/（样张/组件）、scripts/（python/shell/node 脚本），SKILL.md 内用相对路径引用
5. loadSkill 实时扫描目录，立即生效；`<available_skills>` 列表在 ai-chat 启动时缓存，新增 skill 后需重启 ai-chat 才出现在列表里
```

无需修改任何代码。
