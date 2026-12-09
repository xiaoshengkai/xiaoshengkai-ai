/** Browser-only AMap loader coordinated through the shared script element. */

export const AMAP_SCRIPT_ID = "amap-js-api";

const LOAD_TIMEOUT_MS = 15000;
const AMAP_SCRIPT_BASE = "https://webapi.amap.com/maps";
const PLUGINS = ["AMap.PlaceSearch", "AMap.Geocoder", "AMap.Riding", "AMap.MoveAnimation"];

type LoaderWindow = {
  AMap?: any;
  _AMapSecurityConfig?: { securityJsCode: string };
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
};

type LoaderScript = {
  id: string;
  src: string;
  async: boolean;
  dataset: Record<string, string | undefined>;
  addEventListener(type: "load" | "error", listener: () => void): void;
  removeEventListener(type: "load" | "error", listener: () => void): void;
  remove(): void;
};

type LoaderDocument = {
  createElement(tag: "script"): LoaderScript;
  getElementById(id: string): LoaderScript | null;
  querySelectorAll(selector: string): Iterable<LoaderScript>;
  head: { appendChild(script: LoaderScript): void };
};

interface LoaderOptions {
  window: LoaderWindow;
  document: LoaderDocument;
  key?: string;
  securityCode?: string;
  timeoutMs?: number;
}

function pluginsReady(A: any): boolean {
  return Boolean(A?.PlaceSearch && A?.Geocoder && A?.Riding && A?.Marker?.prototype?.moveAlong);
}

function loadPlugins(A: any, win: LoaderWindow, timeoutMs: number): Promise<any> {
  if (pluginsReady(A)) return Promise.resolve(A);
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      win.clearTimeout(timer);
      error ? reject(error) : resolve(A);
    };
    const timer = win.setTimeout(() => finish(new Error("高德插件加载超时")), timeoutMs);
    try {
      A.plugin(PLUGINS, () => finish(pluginsReady(A) ? undefined : new Error("高德插件加载失败")));
    } catch {
      finish(new Error("高德插件加载失败"));
    }
  });
}

export function createAMapLoader(options: LoaderOptions): () => Promise<any> {
  let loading: Promise<any> | null = null;
  return () => {
    if (loading) return loading;
    const { window: win, document: doc, key, securityCode, timeoutMs = LOAD_TIMEOUT_MS } = options;
    const existingAMap = win.AMap;
    if (existingAMap) return loadPlugins(existingAMap, win, timeoutMs);
    if (!key) return Promise.reject(new Error("未配置 NEXT_PUBLIC_AMAP_JS_KEY，已切换到手动输入"));
    if (securityCode) win._AMapSecurityConfig = { securityJsCode: securityCode };

    const src = `${AMAP_SCRIPT_BASE}?v=2.0&key=${encodeURIComponent(key)}`;
    const fixedScript = doc.getElementById(AMAP_SCRIPT_ID);
    const generation = Number(fixedScript?.dataset.amapGeneration ?? 0) + 1;
    if (fixedScript && (fixedScript.dataset.amapState === "error" || fixedScript.src !== src)) fixedScript.remove();
    const candidates = [doc.getElementById(AMAP_SCRIPT_ID), ...doc.querySelectorAll(`script[src^="${AMAP_SCRIPT_BASE}"]`)];
    let script = candidates.find((node, index) => node && candidates.indexOf(node) === index
      && node.src === src
      && node.dataset.amapState !== "error") ?? null;
    const owned = !script;
    if (!script) {
      script = doc.createElement("script");
      script.id = AMAP_SCRIPT_ID;
      script.src = src;
      script.async = true;
      script.dataset.amapGeneration = String(generation);
      script.dataset.amapState = "loading";
      doc.head.appendChild(script);
    } else {
      script.dataset.amapGeneration ??= "0";
      script.dataset.amapState ??= "loading";
    }
    const currentScript = script;
    const currentGeneration = currentScript.dataset.amapGeneration ?? "0";

    const attempt = new Promise<any>((resolve, reject) => {
      let settled = false;
      const isCurrent = () => currentScript.dataset.amapGeneration === currentGeneration
        && (owned
          ? doc.getElementById(AMAP_SCRIPT_ID) === currentScript
          : [...doc.querySelectorAll(`script[src^="${AMAP_SCRIPT_BASE}"]`)].includes(currentScript));
      const cleanup = () => {
        win.clearTimeout(timer);
        currentScript.removeEventListener("load", onLoad);
        currentScript.removeEventListener("error", onError);
      };
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        currentScript.dataset.amapState = "error";
        if (owned && isCurrent()) currentScript.remove();
        reject(error);
      };
      const onLoad = () => {
        if (settled || !isCurrent()) return;
        const A = win.AMap;
        if (!A) return fail(new Error("高德地图加载失败，请检查网络或 Key，已切换到手动输入"));
        loadPlugins(A, win, timeoutMs).then((loaded) => {
          if (settled || !isCurrent()) return;
          settled = true;
          currentScript.dataset.amapState = "loaded";
          cleanup();
          resolve(loaded);
        }, () => fail(new Error("高德插件加载失败，已切换到手动输入")));
      };
      const onError = () => fail(new Error("高德地图加载失败，请检查网络或 Key，已切换到手动输入"));
      const timer = win.setTimeout(() => fail(new Error("高德地图加载超时，请检查网络，已切换到手动输入")), timeoutMs);
      currentScript.addEventListener("load", onLoad);
      currentScript.addEventListener("error", onError);
      if (currentScript.dataset.amapState === "loaded") onLoad();
    });
    loading = attempt;
    void attempt.catch(() => {
      if (loading === attempt) loading = null;
    });
    return attempt;
  };
}

const loadBrowserAMap = typeof window === "undefined" ? null : createAMapLoader({
  window: window as unknown as LoaderWindow,
  document: document as unknown as LoaderDocument,
  key: process.env.NEXT_PUBLIC_AMAP_JS_KEY,
  securityCode: process.env.NEXT_PUBLIC_AMAP_SECURITY_CODE,
});

export function loadAMap(): Promise<any> {
  return loadBrowserAMap?.() ?? Promise.reject(new Error("高德地图仅支持浏览器环境"));
}
