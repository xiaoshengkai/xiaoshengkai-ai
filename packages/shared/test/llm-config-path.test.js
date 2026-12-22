import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("relocated server bundle reads settings from the ai-chat working directory", () => {
  const root = mkdtempSync(path.join(tmpdir(), "llm-config-"));
  try {
    const cwd = path.join(root, "packages", "ai-chat");
    const settings = path.join(root, "data", "settings");
    const bundle = path.join(root, "bundle", "config.mjs");
    mkdirSync(cwd, { recursive: true });
    mkdirSync(settings, { recursive: true });
    mkdirSync(path.dirname(bundle));
    copyFileSync(fileURLToPath(new URL("../llm/config.js", import.meta.url)), bundle);
    writeFileSync(path.join(settings, "providers.json"), JSON.stringify({ example: { enabled: true } }));
    writeFileSync(path.join(settings, "selection.json"), JSON.stringify({ chat: { provider: "example" } }));
    const env = { ...process.env };
    delete env.LLM_SETTINGS_DIR;
    const output = execFileSync(process.execPath, ["--input-type=module", "-e", `
      import { readProviders, readSelection } from ${JSON.stringify(bundle)};
      console.log(JSON.stringify([readProviders(), readSelection()]));
    `], { cwd, env, encoding: "utf8" });
    assert.deepEqual(JSON.parse(output), [{ example: { enabled: true } }, { chat: { provider: "example" } }]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
