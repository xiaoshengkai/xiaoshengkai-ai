import fs from "node:fs";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export async function generateDashboard(report, outFile) {
  const usageRows = report.ourUsage.map((u) => `
      <tr>
        <td>${esc(u.module)}</td>
        <td>${esc(u.provider)}</td>
        <td>${esc(u.model)}</td>
        <td>${u.enabled ? '<span class="ok">启用</span>' : '<span class="bad">停用</span>'}</td>
      </tr>`).join("");

  const providerRows = report.providers.map((p) => `
      <tr>
        <td>${esc(p.label)}</td>
        <td>${esc(p.provider)}</td>
        <td>${(p.models ?? []).map(esc).join("、") || "—"}</td>
        <td>${(p.added ?? []).length ? `<span class="new">${(p.added ?? []).map(esc).join("、")}</span>` : "—"}</td>
        <td>${(p.removed ?? []).length ? `<span class="rm">${(p.removed ?? []).map(esc).join("、")}</span>` : "—"}</td>
      </tr>`).join("");

  const banner = report.baseline ? '<p class="banner">首次运行，已建立基线，无今日变更</p>' : "";

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>模型观察站</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; background: #f5f5f4; color: #1c1917; }
  .wrap { max-width: 960px; margin: 0 auto; padding: 24px 16px 48px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .sub { color: #78716c; font-size: 12px; margin: 0 0 20px; }
  h2 { font-size: 14px; margin: 28px 0 8px; border-left: 4px solid #2563eb; padding-left: 8px; }
  table { width: 100%; border-collapse: collapse; background: #fff; border: 2px solid #1c1917; }
  th, td { text-align: left; padding: 8px 10px; font-size: 13px; border-bottom: 1px solid #e7e5e4; vertical-align: top; }
  th { background: #1c1917; color: #fff; font-weight: 600; }
  tr:last-child td { border-bottom: none; }
  .new { color: #16a34a; font-weight: 700; }
  .rm { color: #dc2626; text-decoration: line-through; }
  .ok { color: #16a34a; font-weight: 700; }
  .bad { color: #dc2626; }
  .banner { background: #fef3c7; border: 2px solid #1c1917; padding: 8px 10px; font-size: 13px; }
  .foot { color: #a8a29e; font-size: 11px; margin-top: 20px; }
</style>
</head>
<body>
  <div class="wrap">
    <h1>模型观察站</h1>
    <p class="sub">每日盘点接入模型与市面上可用模型，对比并列出今日更新 · ${esc(report.generatedAt)}</p>
    ${banner}
    <h2>我们当前在用</h2>
    <table><thead><tr><th>模块</th><th>Provider</th><th>模型</th><th>状态</th></tr></thead><tbody>${usageRows}</tbody></table>
    <h2>市面上模型清单</h2>
    <table><thead><tr><th>供应商</th><th>Provider</th><th>模型列表</th><th>今日新增</th><th>今日移除</th></tr></thead><tbody>${providerRows}</tbody></table>
    <p class="foot">清单来自 catalog.json（手工维护）；「自动拉取 provider 最新模型」待后续接入。</p>
  </div>
</body>
</html>`;

  fs.writeFileSync(outFile, html, "utf-8");
  console.log(`[DASHBOARD] 已生成: ${outFile}`);
}
