// 技能 SKILL.md frontmatter 解析：支持单行值 + `>`（折叠）/ `|`（字面）多行块标量。
// ai-chat（buildSkillList）与 mcp（loadSkill）共用，避免两处各自维护且多行描述解析不一致。
/**
 * @returns {{ [key: string]: string } | null}
 */
export function parseSkillFrontmatter(content) {
  const m = content.match(/^---\s*\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;

  const meta = {};
  let key = null;
  let scalar = "plain"; // plain | folded | literal
  let buf = [];

  for (const rawLine of m[1].split(/\r?\n/)) {
    const kv = rawLine.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (kv) {
      if (key !== null) meta[key] = joinScalar(scalar, buf);
      key = kv[1];
      const rest = kv[2].trim();
      if (rest === ">" || rest === ">-" || rest === ">+") {
        scalar = "folded";
        buf = [];
      } else if (rest === "|" || rest === "|-" || rest === "|+") {
        scalar = "literal";
        buf = [];
      } else {
        scalar = "plain";
        buf = [rest];
      }
    } else if (key !== null && scalar !== "plain") {
      buf.push(rawLine.replace(/^ {0,4}/, ""));
    }
  }
  if (key !== null) meta[key] = joinScalar(scalar, buf);
  return meta;
}

function joinScalar(scalar, buf) {
  const text = buf.join(scalar === "folded" ? " " : "\n");
  return text.trim();
}
