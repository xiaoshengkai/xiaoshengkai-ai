import test from "node:test";
import assert from "node:assert/strict";
import {
  filterToolsByMode,
  filterWebTools,
  markApprovalTools,
  WRITE_TOOLS,
  GENERATE_TOOLS,
  SIDE_EFFECT_TOOLS,
  READ_TOOLS,
  CHAT_DENY,
  WEB_TOOLS,
  MODE_INFO,
  buildToolsSection,
} from "../src/lib/modes";

const ALL = {
  readFile: {},
  readDirectory: {},
  searchWeb: {},
  searchKnowledge: {},
  generateImage: {},
  generateDiagram: {},
  generateMusic: {},
  loadSkill: {},
  generateXiaohongshuNote: {},
  checkXiaohongshuNoteProgress: {},
  updateXiaohongshuNote: {},
  exportXiaohongshuNote: {},
  scrapeWebPage: {},
  mapWebsite: {},
  crawlWebsite: {},
  parseDocument: {},
  exec: {},
  writeFile: {},
  deleteFile: {},
  addKnowledge: {},
  restoreKnowledgeById: {},
  convertDocument: {},
  someFutureWriteTool: {},
};

test("build 模式保留全部工具（原对象引用）", () => {
  const out = filterToolsByMode(ALL, "build");
  assert.equal(out, ALL);
});

test("chat 模式剥离写工具与 skill/笔记，保留只读与生成工具", () => {
  const out = filterToolsByMode(ALL, "chat");
  assert.ok(out.readFile);
  assert.ok(out.searchWeb);
  assert.ok(out.searchKnowledge);
  assert.ok(out.generateImage);
  for (const w of WRITE_TOOLS) assert.ok(!(w in out), `chat 模式不应包含 ${w}`);
  for (const w of CHAT_DENY) assert.ok(!(w in out), `chat 模式不应包含 ${w}`);
});

test("plan 模式只读白名单：保留调研工具，剥离生成/写/执行与未知工具", () => {
  const out = filterToolsByMode(ALL, "plan");
  for (const r of ["readFile", "searchWeb", "searchKnowledge", "loadSkill", "scrapeWebPage", "parseDocument"]) {
    assert.ok(out[r], `plan 应保留只读工具 ${r}`);
  }
  for (const denied of [
    ...WRITE_TOOLS,
    "generateImage",
    "generateDiagram",
    "generateMusic",
    "generateXiaohongshuNote",
    "checkXiaohongshuNoteProgress",
    "convertDocument",
    "someFutureWriteTool",
  ]) {
    assert.ok(!(denied in out), `plan 不应包含 ${denied}`);
  }
});

test("markApprovalTools：build 给副作用工具加审批标记，只读工具不加", () => {
  const out = markApprovalTools(ALL, "build");
  assert.equal((out.generateImage as { needsApproval?: boolean }).needsApproval, true);
  assert.equal((out.writeFile as { needsApproval?: boolean }).needsApproval, true);
  assert.equal((out.exec as { needsApproval?: boolean }).needsApproval, true);
  assert.equal((out.convertDocument as { needsApproval?: boolean }).needsApproval, true);
  assert.equal((out.readFile as { needsApproval?: boolean }).needsApproval, undefined);
  assert.equal((out.searchKnowledge as { needsApproval?: boolean }).needsApproval, undefined);
});

test("markApprovalTools：非 build 模式不标记", () => {
  assert.equal(markApprovalTools(ALL, "plan"), ALL);
  assert.equal(markApprovalTools(ALL, "chat"), ALL);
});

test("明确允许后续所有操作后不加审批，但 plan 权限仍然只读", () => {
  assert.equal(markApprovalTools(ALL, "build", true), ALL);
  const plan = filterToolsByMode(ALL, "plan");
  assert.ok(!("writeFile" in markApprovalTools(plan, "plan", true)));
});

test("连续授权保留当前审批的 SDK 校验，新调用免审批", () => {
  const out = markApprovalTools({ writeFile: {} }, "build", true, ["pending"]);
  const check = (out.writeFile as { needsApproval: (input: unknown, options: { toolCallId: string }) => boolean }).needsApproval;
  assert.equal(check({}, { toolCallId: "pending" }), true);
  assert.equal(check({}, { toolCallId: "next" }), false);
});

test("build 未分类的新工具也必须审批，轮询工具无需审批", () => {
  const out = markApprovalTools({ futureTool: {}, checkImageProgress: {} }, "build");
  assert.equal((out.futureTool as { needsApproval?: boolean }).needsApproval, true);
  assert.equal((out.checkImageProgress as { needsApproval?: boolean }).needsApproval, undefined);
});

test("SIDE_EFFECT_TOOLS 覆盖写工具与生成/转换工具", () => {
  for (const t of ["exec", "writeFile", "addKnowledge", "exportXiaohongshuNote", "generateImage", "generateDiagram", "generateMusic", "convertDocument"]) {
    assert.ok(SIDE_EFFECT_TOOLS.has(t), `缺少 ${t}`);
  }
});

test("READ_TOOLS 与 GENERATE_TOOLS 无交集", () => {
  for (const t of READ_TOOLS) {
    assert.ok(!GENERATE_TOOLS.has(t), `${t} 不应同时是生成工具`);
  }
});

test("webSearch=false 剥离全部联网工具", () => {
  const out = filterWebTools(ALL, false);
  assert.ok(out.searchKnowledge);
  assert.ok(out.readFile);
  for (const w of WEB_TOOLS) assert.ok(!(w in out), `关闭联网时不应包含 ${w}`);
});

test("webSearch=true 保留联网工具", () => {
  const out = filterWebTools(ALL, true);
  assert.equal(out, ALL);
});

test("WRITE_TOOLS 覆盖 exec/文件写/知识库写/笔记改·导出", () => {
  for (const t of ["exec", "writeFile", "appendFile", "replaceInFile", "createDirectory", "deleteFile", "moveFile", "addKnowledge", "updateKnowledge", "deleteKnowledge", "restoreKnowledgeById", "updateXiaohongshuNote", "exportXiaohongshuNote"]) {
    assert.ok(WRITE_TOOLS.has(t), `缺少 ${t}`);
  }
});

test("MODE_INFO 覆盖三种模式，canWrite 与写工具权限一致", () => {
  assert.deepEqual(Object.keys(MODE_INFO).sort(), ["build", "chat", "plan"]);
  assert.equal(MODE_INFO.chat.canWrite, false);
  assert.equal(MODE_INFO.plan.canWrite, false);
  assert.equal(MODE_INFO.build.canWrite, true);
  for (const m of ["chat", "plan", "build"] as const) {
    assert.ok(MODE_INFO[m].label.length > 0, `${m} 缺 label`);
    assert.ok(MODE_INFO[m].instruction.length > 0, `${m} 缺 instruction`);
  }
});

test("plan 指令要求只读并产出计划", () => {
  const t = MODE_INFO.plan.instruction;
  assert.match(t, /只读/);
  assert.match(t, /计划/);
});

test("build 用审批卡统一确认，禁止先文字确认再弹卡", () => {
  assert.match(MODE_INFO.build.instruction, /直接提出工具调用/);
  assert.match(MODE_INFO.build.instruction, /不要先用文字要求用户回复/);
  assert.match(MODE_INFO.build.instruction, /需求有歧义/);
});

test("工具清单：build 广告写工具，chat/plan 不广告", () => {
  const build = buildToolsSection("build", true, true);
  assert.match(build, /exec\(/);
  assert.match(build, /addKnowledge/);
  assert.match(build, /replaceInFile/);

  for (const m of ["chat", "plan"] as const) {
    const s = buildToolsSection(m, true, true);
    assert.match(s, /searchKnowledge/);
    assert.doesNotMatch(s, /exec\(/, `${m} 不应广告 exec`);
    assert.doesNotMatch(s, /addKnowledge/, `${m} 不应广告 addKnowledge`);
    assert.doesNotMatch(s, /replaceInFile/, `${m} 不应广告 replaceInFile`);
  }
});

test("工具清单：chat 不广告 skill 与小红书笔记，plan 广告 skill 但不广告生成/笔记", () => {
  assert.doesNotMatch(buildToolsSection("chat", true, true), /loadSkill/);
  assert.doesNotMatch(buildToolsSection("chat", true, true), /generateXiaohongshuNote/);
  assert.match(buildToolsSection("plan", true, true), /loadSkill/);
  assert.doesNotMatch(buildToolsSection("plan", true, true), /generateXiaohongshuNote/);
  assert.doesNotMatch(buildToolsSection("plan", true, true), /generateImage/);
  assert.doesNotMatch(buildToolsSection("plan", true, true), /generateDiagram/);
});

test("工具清单：webSearch=false 不广告联网工具", () => {
  assert.doesNotMatch(buildToolsSection("build", true, false), /searchWeb/);
  assert.match(buildToolsSection("build", true, true), /searchWeb/);
});

test("无工具时给出降级提示", () => {
  assert.match(buildToolsSection("chat", false), /无可用工具/);
  assert.match(buildToolsSection("build", false), /无可用工具/);
});

test("build 上线前提示同步对应文档", () => {
  const prompt = buildToolsSection("build", true);
  for (const file of ["ARCHITECTURE.md", "DESIGN.md", "CHANGELOG.md", "README"]) {
    assert.ok(prompt.includes(file));
  }
});
