import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const SKILLS_DIR = path.resolve(SCRIPT_DIR, "../../../skills");

function parseFrontmatter(content) {
  const match = content.match(/^---\n([\s\S]*?)\n---/);
  if (!match) return null;
  const frontmatter = {};
  const lines = match[1].split("\n");
  for (const line of lines) {
    const idx = line.indexOf(":");
    if (idx > 0) {
      frontmatter[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
  }
  return frontmatter;
}

function discoverSkills() {
  if (!fs.existsSync(SKILLS_DIR)) {
    console.error("[loadSkill] SKILLS_DIR not found");
    return [];
  }
  const entries = fs.readdirSync(SKILLS_DIR, { withFileTypes: true });
  return entries
    .filter(e => e.isDirectory())
    .map(e => {
      const skillFile = path.join(SKILLS_DIR, e.name, "SKILL.md");
      if (!fs.existsSync(skillFile)) return null;
      const content = fs.readFileSync(skillFile, "utf-8");
      const meta = parseFrontmatter(content);
      if (!meta?.name || !meta?.description) return null;
      return { name: meta.name, description: meta.description };
    })
    .filter(Boolean);
}

// 递归列出 skill 目录下所有资源文件（相对路径），供 agent 用 readFile/exec 定位
function listFiles(dir, base, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full);
    if (entry.isDirectory()) listFiles(full, base, out);
    else out.push(rel);
  }
  return out;
}

export function register(server) {
  server.tool(
    "loadSkill",
    "加载指定 skill 的完整知识内容。不传 name 时返回所有可用 skill 列表（含名称和简短描述）；传 name 时返回 SKILL.md 全文、Base directory 绝对路径及 skill 目录下的资源文件清单（<skill_files>），相对路径均以 Base directory 为基准。",
    {
      name: z.string().optional().describe("skill 名称，不传则返回可用 skill 列表"),
    },
    async ({ name }) => {
      try {
        if (!name) {
          const skills = discoverSkills();
          return { content: [{ type: "text", text: JSON.stringify({ ok: true, skills }) }] };
        }

        const skillFile = path.join(SKILLS_DIR, name, "SKILL.md");
        if (!fs.existsSync(skillFile)) {
          const available = discoverSkills();
          return {
            content: [{ type: "text", text: JSON.stringify({ ok: false, error: `skill "${name}" 不存在`, availableSkills: available }) }],
          };
        }

        const content = fs.readFileSync(skillFile, "utf-8");
        const skillDir = path.join(SKILLS_DIR, name);
        const files = listFiles(skillDir, skillDir);
        const body = `${content}

Base directory for this skill: ${skillDir}
Relative paths in this skill (references/, assets/, scripts/ 等) 均相对于此目录。

<skill_files>
${files.join("\n")}
</skill_files>`;
        return { content: [{ type: "text", text: body }] };
      } catch (err) {
        return { content: [{ type: "text", text: JSON.stringify({ ok: false, error: err.message }) }] };
      }
    },
  );
}
