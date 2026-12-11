import fs from "node:fs";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function chips(models) {
  return (models ?? []).map((m) => `<span class="chip">${esc(m)}</span>`).join("");
}

function providerCards(providers) {
  return providers.map((p) => {
    const addedSet = new Set(p.added ?? []);
    const modelChips = (p.models ?? []).map((m) =>
      `<span class="chip${addedSet.has(m) ? " new" : ""}">${esc(m)}${addedSet.has(m) ? " +新" : ""}</span>`).join("");
    const removed = (p.removed ?? []).length
      ? `<div class="removed">今日移除：${(p.removed ?? []).map((m) => `<span class="chip rm">${esc(m)}</span>`).join("")}</div>`
      : "";
    const src = p.source === "native" ? "原生" : p.source === "openrouter" ? "OpenRouter" : "无列表";
    return `
    <div class="pcard">
      <div class="phead">
        <span class="plabel">${esc(p.label)}</span>
        <span class="pmeta">${esc(p.key)} · ${src} · ${(p.models ?? []).length} 模型</span>
      </div>
      <div class="chips">${modelChips}</div>
      ${removed}
    </div>`;
  }).join("");
}

function usageItems(usage) {
  return usage.map((u) => `
    <div class="item">
      <span class="rank">${esc(u.module)}</span>
      <span class="chip">${esc(u.provider)}</span>
      <span class="chip strong">${esc(u.model)}</span>
      <span class="dot ${u.enabled ? "ok" : "off"}"></span>
    </div>`).join("");
}

function othersDetails(others) {
  if (!others?.length) return '<p class="empty">暂无全球其他 provider 数据</p>';
  return others.map((o) => `
    <details class="oprovider">
      <summary><b>${esc(o.prefix)}</b> · ${o.count} 模型</summary>
      <div class="chips">${chips(o.models)}</div>
    </details>`).join("");
}

export async function generateDashboard(report, outFile) {
  const changes = report.providers.reduce((n, p) => n + (p.added?.length ?? 0) + (p.removed?.length ?? 0), 0);
  const modelTotal = report.providers.reduce((n, p) => n + (p.models?.length ?? 0), 0);
  const othersTotal = report.others.reduce((n, o) => n + o.count, 0);
  const banner = report.baseline ? '<div class="banner">首次运行，已建立基线，无今日变更</div>' : "";

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>模型观察站</title>
<style>
:root{
  --bg:#FFFFFF;--muted:#F5F5F5;--ink:#000000;--yellow:#FFE135;--green:#16A34A;--red:#DC2626;
  --font-body:'Inter',-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;
  --font-title:'Plus Jakarta Sans','Inter',-apple-system,sans-serif;
  --font-mono:'JetBrains Mono',ui-monospace,'SF Mono',Menlo,Consolas,monospace;
}
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{font-family:var(--font-body);background:var(--bg);color:var(--ink);min-height:100vh;-webkit-font-smoothing:antialiased}
.header{background:var(--yellow);border-bottom:3px solid var(--ink);padding:32px 20px 26px}
.header-inner{max-width:1080px;margin:0 auto}
.brand{display:inline-block;font-family:var(--font-title);font-weight:800;font-size:clamp(24px,5vw,34px);letter-spacing:-0.5px;background:var(--yellow);border:3px solid var(--ink);box-shadow:6px 6px 0 var(--ink);padding:10px 22px}
.meta{display:flex;flex-wrap:wrap;gap:10px;margin-top:22px}
.stat{background:var(--bg);border:3px solid var(--ink);box-shadow:4px 4px 0 var(--ink);padding:8px 14px;font-family:var(--font-mono);font-size:12.5px;font-weight:700}
.stat b{font-size:15px}
.banner{background:#FEF3C7;border:3px solid var(--ink);box-shadow:4px 4px 0 var(--ink);padding:10px 14px;font-size:13px;font-weight:700}
.container{max-width:1080px;margin:0 auto;padding:30px 18px 50px}
h2{font-family:var(--font-title);font-weight:800;font-size:18px;margin:30px 0 12px;display:flex;align-items:center;gap:8px}
h2 .tag{font-family:var(--font-mono);font-size:12px;font-weight:800;background:var(--bg);border:2px solid var(--ink);box-shadow:2px 2px 0 var(--ink);padding:1px 8px}
.card{background:var(--bg);border:3px solid var(--ink);box-shadow:6px 6px 0 var(--ink);padding:4px 18px}
.item{display:flex;align-items:center;gap:10px;padding:12px 0;border-bottom:2px solid var(--ink);flex-wrap:wrap}
.item:last-child{border-bottom:none}
.rank{font-family:var(--font-mono);font-weight:800;font-size:12px;border:2px solid var(--ink);box-shadow:2px 2px 0 var(--ink);min-width:64px;padding:4px 8px;text-align:center;background:var(--yellow)}
.chip{display:inline-flex;align-items:center;font-family:var(--font-mono);font-size:12px;font-weight:700;background:var(--bg);border:2px solid var(--ink);box-shadow:2px 2px 0 var(--ink);padding:3px 9px;white-space:nowrap}
.chip.strong{background:var(--muted)}
.chip.new{background:var(--green);color:#fff;text-shadow:0 1px 0 rgba(0,0,0,.2)}
.chip.rm{background:var(--red);color:#fff;text-decoration:line-through}
.chip.dim{opacity:.5}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.dot{width:12px;height:12px;border:2px solid var(--ink);box-shadow:2px 2px 0 var(--ink);flex-shrink:0}
.dot.ok{background:var(--green)}.dot.off{background:var(--muted)}
.pcard{background:var(--bg);border:3px solid var(--ink);box-shadow:6px 6px 0 var(--ink);padding:16px 18px;margin-bottom:18px}
.phead{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.plabel{font-family:var(--font-title);font-weight:800;font-size:17px}
.pmeta{font-family:var(--font-mono);font-size:11.5px;color:#555}
.removed{margin-top:10px;font-family:var(--font-mono);font-size:11.5px;font-weight:700;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.oprovider{background:var(--bg);border:2px solid var(--ink);box-shadow:3px 3px 0 var(--ink);padding:10px 14px;margin-bottom:8px}
.oprovider summary{cursor:pointer;font-family:var(--font-mono);font-size:13px;font-weight:700;list-style:none;display:flex;align-items:center;gap:6px}
.oprovider summary::before{content:"▸";transition:transform .15s}
.oprovider[open] summary::before{transform:rotate(90deg)}
.oprovider summary::-webkit-details-marker{display:none}
.oprovider .chips{margin-top:10px}
.empty{text-align:center;padding:24px;font-family:var(--font-mono);font-size:13px;color:#888;font-weight:700}
.footer{max-width:1080px;margin:0 auto;padding:0 18px 50px;text-align:center;font-family:var(--font-mono);font-size:12px;color:#666}
@media (max-width:640px){.brand{font-size:22px}.rank{min-width:0}.item{flex-wrap:wrap}}
</style>
</head>
<body>
<div class="header">
  <div class="header-inner">
    <span class="brand">🤖 模型观察站</span>
    <div class="meta">
      <span class="stat">🕙 <b>${esc(report.generatedAt)}</b></span>
      <span class="stat">🆕 今日变更 <b>${changes}</b></span>
      <span class="stat">🧩 接入 <b>${report.providers.length}</b> 家</span>
      <span class="stat">🧠 接入模型 <b>${modelTotal}</b></span>
      <span class="stat">🌍 全球其他 <b>${report.others.length}</b> 家 · ${othersTotal} 模型</span>
    </div>
  </div>
</div>
<div class="container">
  ${banner}
  <h2>我们当前在用 <span class="tag">${report.ourUsage.length}</span></h2>
  <div class="card">${usageItems(report.ourUsage)}</div>

  <h2>我们接入的 provider <span class="tag">${report.providers.length}</span></h2>
  ${providerCards(report.providers)}

  <h2>全球其他主流 <span class="tag">${report.others.length}</span></h2>
  ${othersDetails(report.others)}
</div>
<p class="footer">数据源：我们 provider 原生 /models + OpenRouter 公开模型清单 · 仅观察对比，不自动切换上线</p>
</body>
</html>`;

  fs.writeFileSync(outFile, html, "utf-8");
  console.log(`[DASHBOARD] 已生成: ${outFile}`);
}
