import test from "node:test";
import assert from "node:assert/strict";
import { AMAP_SCRIPT_ID, createAMapLoader } from "../merchant-takeout/client/components/amap-loader";

class FakeScript {
  id = "";
  src = "";
  async = false;
  dataset: Record<string, string> = {};
  private listeners = new Map<string, Set<() => void>>();

  constructor(private removeSelf: () => void) {}

  addEventListener(type: string, listener: () => void) {
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: () => void) {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: "load" | "error") {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
  }

  remove() {
    this.removeSelf();
  }
}

function fakeBrowser() {
  const scripts: FakeScript[] = [];
  const document = {
    createElement: () => {
      let script: FakeScript;
      script = new FakeScript(() => {
        const index = scripts.indexOf(script);
        if (index >= 0) scripts.splice(index, 1);
      });
      return script;
    },
    getElementById: (id: string) => scripts.find((script) => script.id === id) ?? null,
    querySelectorAll: () => scripts,
    head: { appendChild: (script: FakeScript) => scripts.push(script) },
  };
  const window = {
    AMap: undefined as any,
    setTimeout,
    clearTimeout,
  };
  return { document, window, scripts };
}

const readyAMap = () => ({
  PlaceSearch: class {},
  Geocoder: class {},
  Riding: class {},
  Marker: class { moveAlong() {} },
});

test("AMap loader：独立模块并发调用只注入一个固定 id script", async () => {
  const browser = fakeBrowser();
  const options = { ...browser, key: "test-key", timeoutMs: 1000 };
  const first = createAMapLoader(options)();
  const second = createAMapLoader(options)();

  assert.equal(browser.scripts.length, 1);
  assert.equal(browser.scripts[0].id, AMAP_SCRIPT_ID);
  browser.window.AMap = readyAMap();
  browser.scripts[0].dispatch("load");

  assert.equal(await first, browser.window.AMap);
  assert.equal(await second, browser.window.AMap);
});

test("AMap loader：复用页面已有的同源 AMap script", async () => {
  const browser = fakeBrowser();
  const existing = browser.document.createElement();
  existing.id = "existing-amap";
  existing.src = "https://webapi.amap.com/maps?v=2.0&key=existing-key";
  existing.dataset.amapState = "loading";
  browser.document.head.appendChild(existing);

  const loading = createAMapLoader({ ...browser, key: "existing-key", timeoutMs: 1000 })();
  assert.equal(browser.scripts.length, 1);
  browser.window.AMap = readyAMap();
  existing.dispatch("load");
  assert.equal(await loading, browser.window.AMap);
});

test("AMap loader：失败移除自建节点后可重试，旧代际 load 不影响新代际", async () => {
  const browser = fakeBrowser();
  const options = { ...browser, key: "test-key", timeoutMs: 1000 };
  const load = createAMapLoader(options);
  const failed = load();
  const oldScript = browser.scripts[0];
  oldScript.dispatch("error");
  await assert.rejects(failed);
  assert.equal(browser.scripts.length, 0);

  const retried = load();
  const newScript = browser.scripts[0];
  let resolved = false;
  void retried.then(() => { resolved = true; });
  browser.window.AMap = readyAMap();
  oldScript.dispatch("load");
  await Promise.resolve();
  assert.equal(resolved, false);

  newScript.dispatch("load");
  assert.equal(await retried, browser.window.AMap);
});

test("AMap loader：重试前移除固定 id 的 error 节点", async () => {
  const browser = fakeBrowser();
  const failedScript = browser.document.createElement();
  failedScript.id = AMAP_SCRIPT_ID;
  failedScript.src = "https://webapi.amap.com/maps?v=2.0&key=test-key";
  failedScript.dataset.amapState = "error";
  browser.document.head.appendChild(failedScript);

  const loading = createAMapLoader({ ...browser, key: "test-key", timeoutMs: 1000 })();
  const replacement = browser.scripts[0];

  assert.equal(browser.scripts.length, 1);
  assert.notEqual(replacement, failedScript);
  assert.equal(browser.document.getElementById(AMAP_SCRIPT_ID), replacement);
  browser.window.AMap = readyAMap();
  replacement.dispatch("load");
  assert.equal(await loading, browser.window.AMap);
});

test("AMap loader：不复用 src 不匹配的固定 id loading 节点", async () => {
  const browser = fakeBrowser();
  const staleScript = browser.document.createElement();
  staleScript.id = AMAP_SCRIPT_ID;
  staleScript.src = "https://webapi.amap.com/maps?v=1.4.15&key=old-key";
  staleScript.dataset.amapState = "loading";
  browser.document.head.appendChild(staleScript);

  const loading = createAMapLoader({ ...browser, key: "test-key", timeoutMs: 1000 })();
  const replacement = browser.scripts[0];

  assert.equal(browser.scripts.length, 1);
  assert.notEqual(replacement, staleScript);
  assert.equal(replacement.src, "https://webapi.amap.com/maps?v=2.0&key=test-key");
  assert.equal(browser.document.getElementById(AMAP_SCRIPT_ID), replacement);
  browser.window.AMap = readyAMap();
  replacement.dispatch("load");
  assert.equal(await loading, browser.window.AMap);
});

test("AMap loader：复用节点失败时不删除他人节点，重试创建自己的固定 id 节点", async () => {
  const browser = fakeBrowser();
  const existing = browser.document.createElement();
  existing.id = "host-amap";
  existing.src = "https://webapi.amap.com/maps?v=2.0&key=test-key";
  existing.dataset.amapState = "loading";
  browser.document.head.appendChild(existing);
  const load = createAMapLoader({ ...browser, key: "test-key", timeoutMs: 1000 });

  const failed = load();
  existing.dispatch("error");
  await assert.rejects(failed);
  assert.equal(browser.scripts[0], existing);

  const retried = load();
  assert.equal(browser.scripts.length, 2);
  assert.equal(browser.scripts[1].id, AMAP_SCRIPT_ID);
  browser.window.AMap = readyAMap();
  browser.scripts[1].dispatch("load");
  assert.equal(await retried, browser.window.AMap);
});
