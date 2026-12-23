import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSkillFrontmatter } from "../skill-frontmatter.js";

test("单行值", () => {
  const meta = parseSkillFrontmatter("---\nname: task\ndescription: 创建定时任务\n---\n\n正文");
  assert.equal(meta.name, "task");
  assert.equal(meta.description, "创建定时任务");
});

test("折叠多行 description: >", () => {
  const meta = parseSkillFrontmatter(
    "---\nname: x\ndescription: >\n  line one\n  line two\n---\n"
  );
  assert.equal(meta.name, "x");
  assert.equal(meta.description, "line one line two");
});

test("字面多行 description: |", () => {
  const meta = parseSkillFrontmatter(
    "---\nname: y\ndescription: |\n  a\n  b\n---\n"
  );
  assert.equal(meta.description, "a\nb");
});

test("无 frontmatter 返回 null", () => {
  assert.equal(parseSkillFrontmatter("正文没有 frontmatter"), null);
});
