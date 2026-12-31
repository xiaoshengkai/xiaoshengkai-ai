/**
 * 贝壳房源跟踪 HTML 仪表盘生成器
 * 项目 UI 风格：Neo-Brutalism（纯白底 / 黑实线 / 硬阴影 / 电光黄 / 等宽数字）
 * 数据内嵌 JSON + 原生 JS 渲染（支持表头排序）
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { elevatorText } from "./parser.js";
import { config } from "./config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DASHBOARD_FILE = process.env.BEIKE_DASHBOARD_FILE || path.join(__dirname, "dashboard.html");

const GROUP_THEME = {
  donghu: { color: "#4D7CFE", soft: "#D6E4FF" },
  gaobu: { color: "#16A34A", soft: "#D9F2E2" },
  didang: { color: "#FF5C8A", soft: "#FFDCE7" },
  lianghu: { color: "#8B5CF6", soft: "#E8DEFF" },
};

const CHANGE_THEME = {
  added: { color: "#16A34A", label: "新上架", emoji: "🆕" },
  priceDown: { color: "#4D7CFE", label: "降价", emoji: "📉" },
  priceUp: { color: "#FF5C8A", label: "涨价", emoji: "📈" },
  removed: { color: "#6B7280", label: "本次未检出（非成交确认）", emoji: "🚪" },
};

function jsonForScript(data) {
  return JSON.stringify(data).replace(/</g, "\\u003c").replace(/\u2028|\u2029/g, "");
}

function escapeHtmlText(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmt(n) {
  return n == null ? "—" : Number(n).toLocaleString("zh-CN");
}

function buildPayload({ date, fetchedAt, houses, changes, groupLabels, baselineDate, status, coverage = {}, progress = "", pause = null, verification = null }) {
  // 街道 → 小区 二级分组（给定房源子集）
  const buildGroups = (list) => {
    const out = [];
    for (const [key, label] of Object.entries(groupLabels)) {
      const gh = list.filter((h) => h.group === key);
      const byCommunity = new Map();
      for (const h of gh) {
        if (!byCommunity.has(h.community)) byCommunity.set(h.community, []);
        byCommunity.get(h.community).push({
          id: h.id,
          title: h.title,
          url: h.url,
          layout: h.layout,
          size: h.size,
          floorLevel: h.floorLevel,
          totalFloors: h.totalFloors,
          elevator: elevatorText(h.totalFloors),
          orientation: h.orientation || "—",
          totalPrice: h.totalPrice,
          unitPrice: h.unitPrice,
          follows: h.follows,
          publishText: h.publishText,
          tags: h.tags || [],
          days: h.firstSeen ? Math.max(0, daysBetween(h.firstSeen, date)) : null,
          priceChanges: h.priceChanges || 0,
          reappeared: Boolean(h.reappeared),
          observedAt: h.observedAt || null,
        });
      }
      const communities = [...byCommunity.entries()]
        .map(([name, houses]) => ({ name, houses: houses.sort((a, b) => a.totalPrice - b.totalPrice) }))
        .sort((a, b) => config.communities.findIndex(c=>c.name===a.name)-config.communities.findIndex(c=>c.name===b.name));
      if (communities.length) out.push({ key, label, communities, count: gh.length });
    }
    return out;
  };

  // 双区块：三室+（≥3室 全域）/ 二室+（≥2室 · 御景华庭一~五期，track2 标记）
  const groups = buildGroups(houses);

  return {
    date,
    fetchedAt,
    coverage,
    progress,
    pause,
    verification,
    baselineDate: baselineDate || null,
    status: status || { ok: true, at: null, error: null },
    summary: buildSummary(houses, changes),
    totals: {
      houses: houses.length,
      communities: groups.reduce((n, g) => n + g.communities.length, 0),
      groups: Object.fromEntries(groups.map((g) => [g.label, g.count])),
    },
    groups,
    changes: changes
      ? {
          added: changes.added.map(toChangeItem),
          priceDown: changes.priceDown.map((c) => ({ ...toChangeItem(c.after), prevTotal: c.before.totalPrice, delta: c.deltaTotal })),
          priceUp: changes.priceUp.map((c) => ({ ...toChangeItem(c.after), prevTotal: c.before.totalPrice, delta: c.deltaTotal })),
          removed: changes.removed.map((h) => ({ ...toChangeItem(h), removedReason: h.removedReason || "" })),
        }
      : null,
  };
}

/** 每日结论：一行人话总结（页面给人看） */
function buildSummary(houses, changes) {
  const n = houses.length;
  if (!houses.length) return "当前筛选条件下暂无在售房源";
  const cheapest = [...houses].sort((a, b) => a.totalPrice - b.totalPrice)[0];
  const low = `最低 ${cheapest.community} ${cheapest.totalPrice}万`;
  if (!changes) return `在跟 ${n} 套 · 暂无可比较的完整基线 · ${low}`;
  const { added, priceDown, priceUp, removed } = changes;
  if (!added.length && !priceDown.length && !priceUp.length && !removed.length) {
    return `今日无变化 · 在跟 ${n} 套 · ${low}`;
  }
  const parts = [];
  if (added.length) parts.push(`新增 ${added.length}`);
  if (priceDown.length) parts.push(`降价 ${priceDown.length}`);
  if (priceUp.length) parts.push(`涨价 ${priceUp.length}`);
  if (removed.length) parts.push(`未检出 ${removed.length}`);
  return `今日${parts.join(" · ")} · 在跟 ${n} 套 · ${low}`;
}

function toChangeItem(h) {
  return {
    id: h.id,
    community: h.community,
    layout: h.layout,
    size: h.size,
    totalPrice: h.totalPrice,
    url: h.url,
    reappeared: Boolean(h.reappeared),
    removedReason: h.removedReason || "",
  };
}

function daysBetween(from, to) {
  return Math.round((new Date(to) - new Date(from)) / 86400000);
}

function render(changes) {
  if (!changes) return '<div class="empty-all">暂无可比较的完整数据。完成相同规则的两次采集后，将展示新增、调价和未检出变化；本次观察见下方房源清单。</div>';
  const parts = [];
  for (const key of ["added", "priceDown", "priceUp", "removed"]) {
    const list = changes[key] || [];
    const t = CHANGE_THEME[key];
    const items = list
      .map((h) => {
        const price =
          h.prevTotal != null
            ? `${fmt(h.prevTotal)} → <span class="chg-badge">${fmt(h.totalPrice)}</span>万 <span class="delta">${h.delta > 0 ? "+" : ""}${h.delta}</span>`
            : `<span class="chg-badge">${fmt(h.totalPrice)}</span>万`;
        const badge = h.reappeared ? '<span class="re-badge">重新上架</span>' : "";
        const reason = h.removedReason ? `<span class="reason">${h.removedReason}</span>` : "";
        return `<a class="chg-item" href="${h.url}" target="_blank" rel="noopener">
          <span class="chg-addr">${h.community} · ${h.layout} · ${fmt(h.size)}㎡${badge}${reason}</span>
          <span class="chg-price">${price}</span></a>`;
      })
      .join("");
    parts.push(`<div class="chg-card" style="--cc:${t.color};--cs:${t.color}22">
      <div class="chg-head">${t.emoji} ${t.label} <span class="chg-n">${list.length}</span></div>
      ${list.length ? `<div class="chg-list">${items}</div>` : '<div class="chg-empty">无</div>'}
    </div>`);
  }
  return parts.join("");
}

function buildHtml(payload) {
  const formatTime = value => value ? new Date(value).toLocaleString("zh-CN", { timeZone:"Asia/Shanghai",hour12:false }) : "—";
  const coverage = Object.values(payload.coverage);
  const completeCount = coverage.filter(c => c.complete).length;
  const statusLabels = {partial:"部分数据",pending:"待采集",retry:"待重试",running:"执行中断",failed:"采集失败"};
  const stats = Object.entries(payload.totals.groups)
    .map(([label, n]) => `<div class="stat">${label} <b>${n}</b> 套</div>`)
    .join("");
  const summary = `<div class="summary"><span class="s-label">每日结论</span><span class="s-text">${escapeHtmlText(payload.summary)}</span></div>`;
  const banner = payload.status && payload.status.ok === false
    ? `<div class="collection-alert" role="status"><span class="state-tag state-failed">已暂停</span><div class="alert-copy"><strong>自动采集已暂停</strong><p>${escapeHtmlText(payload.status.error || "请检查采集状态")}</p></div><time>${escapeHtmlText(formatTime(payload.pause?.at || payload.status.at))}</time></div>`
    : "";
  for(const observation of coverage) {
    if(observation.baselineDate) observation.name+=`（比较基准 ${observation.baselineDate}）`;
  }
  const changesTitle = payload.baselineDate
    ? `今日变化（对比 ${escapeHtmlText(payload.baselineDate)}）`
    : "今日变化";
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>贝壳房源跟踪 · 绍兴越城</title>
<style>
:root{
  --bg:#FFFFFF;--muted:#F5F5F5;--ink:#000000;--yellow:#FFE135;
  --font-body:'Inter',-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;
  --font-title:'Plus Jakarta Sans','Inter',-apple-system,sans-serif;
  --font-mono:'JetBrains Mono',ui-monospace,'SF Mono',Menlo,Consolas,monospace;
}
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{font-family:var(--font-body);background:var(--bg);color:var(--ink);min-height:100vh;-webkit-font-smoothing:antialiased}
.header{background:var(--yellow);border-bottom:3px solid var(--ink);padding:30px 20px 24px}
.header-inner{max-width:1240px;margin:0 auto}
.brand{display:inline-block;font-family:var(--font-title);font-weight:800;font-size:clamp(22px,4vw,32px);letter-spacing:-.5px;background:var(--yellow);border:3px solid var(--ink);box-shadow:6px 6px 0 var(--ink);padding:10px 22px}
.meta{display:flex;flex-wrap:wrap;gap:10px;margin-top:20px}
.stat{background:var(--bg);border:3px solid var(--ink);box-shadow:4px 4px 0 var(--ink);padding:8px 14px;font-family:var(--font-mono);font-size:12.5px;font-weight:700}
.stat b{font-size:15px}
.summary{max-width:1240px;margin:18px auto 0;display:flex;align-items:center;gap:14px;border:3px solid var(--ink);box-shadow:6px 6px 0 var(--ink);background:var(--ink);padding:12px 18px;flex-wrap:wrap}
.summary .s-label{font-family:var(--font-title);font-weight:800;font-size:13px;background:var(--yellow);border:2px solid var(--yellow);padding:2px 10px;color:var(--ink);flex-shrink:0}
.summary .s-text{font-family:var(--font-mono);font-weight:700;font-size:14px;color:#fff;line-height:1.5}
.summary .s-text b{color:var(--yellow);font-size:16px}
.banner-fail{max-width:1240px;margin:18px auto 0;border:3px solid var(--ink);box-shadow:6px 6px 0 var(--ink);background:#FF5C8A;color:#fff;padding:12px 18px;font-family:var(--font-mono);font-size:13px;font-weight:700;display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.banner-fail b{font-size:14px}
.banner-fail .banner-tip{color:#fff;opacity:.85;font-weight:600}
.container{max-width:1240px;margin:0 auto;padding:26px 18px 60px}
.sect-title{font-family:var(--font-title);font-weight:800;font-size:20px;margin:26px 0 14px;display:flex;align-items:center;gap:10px}
.sect-title::before{content:"";width:14px;height:14px;background:var(--ink)}
.chg-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px}
.chg-card{border:3px solid var(--ink);box-shadow:6px 6px 0 var(--ink);background:var(--bg)}
.chg-head{font-family:var(--font-title);font-weight:800;font-size:15px;padding:10px 14px;border-bottom:3px solid var(--ink);background:var(--cc);color:#fff}
.chg-n{font-family:var(--font-mono);background:var(--bg);color:var(--ink);border:2px solid var(--ink);padding:0 7px;margin-left:6px;font-size:12px}
.chg-list{max-height:340px;overflow:auto}
.chg-item{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:8px 14px;border-bottom:2px dashed #ddd;text-decoration:none;color:var(--ink);font-size:13px}
.chg-item:hover{background:var(--muted)}
.chg-addr{font-weight:600}
.chg-price{font-family:var(--font-mono);font-weight:700;font-size:13px;white-space:nowrap}
.chg-price b{font-size:16px;font-weight:800}
.chg-price .chg-badge{background:var(--yellow);border:2px solid var(--ink);padding:0 6px;font-size:14px;font-weight:800}
.delta{background:var(--cc);color:#fff;padding:1px 6px;font-weight:800}
.re-badge{background:var(--yellow);border:2px solid var(--ink);padding:0 6px;font-size:11px;font-weight:800;margin-left:6px}
.reason{color:#666;font-size:11px;margin-left:6px}
.chg-empty{padding:14px;font-family:var(--font-mono);color:#999;font-size:13px}
.group{border:3px solid var(--ink);box-shadow:8px 8px 0 var(--ink);margin-bottom:26px;background:var(--bg)}
.group-head{display:flex;align-items:center;gap:12px;padding:12px 18px;border-bottom:3px solid var(--ink);background:var(--gc);color:#fff;cursor:pointer}
.group-head .g-label{font-family:var(--font-title);font-weight:800;font-size:17px}
.group-head .g-n{font-family:var(--font-mono);font-size:12px;background:var(--bg);color:var(--ink);border:2px solid var(--ink);padding:1px 8px;font-weight:800}
.community{border-bottom:3px solid var(--ink)}
.community:last-child{border-bottom:none}
.comm-head{display:flex;align-items:center;gap:10px;padding:9px 16px;background:var(--gs);border-bottom:2px solid var(--ink);font-weight:700;font-size:14px;cursor:pointer}
.comm-head .c-n{font-family:var(--font-mono);font-size:11.5px;background:var(--bg);border:2px solid var(--ink);padding:0 7px;font-weight:800}
table{width:100%;border-collapse:collapse;font-size:12.5px}
th{font-family:var(--font-mono);font-size:11px;font-weight:800;background:var(--muted);border-bottom:2px solid var(--ink);padding:7px 8px;cursor:pointer;user-select:none;white-space:nowrap;position:sticky;top:0;z-index:2}
th:hover{background:var(--yellow)}
th .arrow{font-size:9px}
td{padding:7px 8px;border-bottom:1px solid #e8e8e8;vertical-align:middle}
tbody tr:hover{background:#FFFBE8}
td.num{font-family:var(--font-mono);font-weight:700;white-space:nowrap}
td.num .total{font-family:var(--font-mono);font-weight:800;font-size:16px;background:var(--yellow);border:2px solid var(--ink);box-shadow:2px 2px 0 var(--ink);padding:1px 8px;display:inline-block}
td.num .unit{font-size:12px}
td .title-link{color:var(--ink);text-decoration:none;font-weight:600;display:block;max-width:230px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
td .title-link:hover{text-decoration:underline}
.tagchip{display:inline-block;border:1.5px solid var(--ink);background:var(--muted);padding:0 5px;font-size:10.5px;font-weight:700;margin:1px 2px 1px 0;white-space:nowrap}
.dayschip{font-family:var(--font-mono);font-weight:800}
.dayschip.old{background:var(--yellow);padding:0 5px;border:1.5px solid var(--ink)}
.beike-link{font-family:var(--font-mono);font-size:11px;font-weight:800;color:var(--ink);text-decoration:none;border:2px solid var(--ink);padding:1px 7px;background:var(--muted);white-space:nowrap}
.beike-link:hover{background:var(--yellow)}
.footer{max-width:1240px;margin:0 auto;padding:0 18px 50px;font-family:var(--font-mono);font-size:11.5px;color:#888}
.empty-all{border:3px dashed var(--ink);padding:40px;text-align:center;font-family:var(--font-mono);font-size:14px;background:var(--muted)}
.collection-panel{border:3px solid var(--ink);box-shadow:6px 6px 0 var(--ink);margin:0 0 30px;background:var(--bg)}
.collection-toggle{margin-left:auto;border:2px solid var(--ink);box-shadow:3px 3px 0 var(--ink);background:var(--bg);padding:8px 12px;font:700 12px var(--font-mono);cursor:pointer;color:var(--ink)}
.collection-toggle:hover{background:var(--muted)}.collection-toggle:focus-visible,.drawer-close:focus-visible{outline:3px solid #4D7CFE;outline-offset:3px}
.collection-drawer{position:fixed;inset:0 0 0 auto;width:min(960px,95vw);height:100dvh;max-width:none;max-height:none;margin:0;border:0;border-left:3px solid var(--ink);padding:22px;background:var(--bg);color:var(--ink);overflow-y:auto}
.collection-drawer::backdrop{background:rgba(0,0,0,.45)}.drawer-top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:20px}.drawer-top h2{font:800 20px var(--font-title)}
.drawer-close{border:2px solid var(--ink);background:var(--yellow);padding:8px 12px;font-weight:800;cursor:pointer}.collection-drawer .collection-panel{margin-right:6px}
.control-box{border-top:2px solid var(--ink);padding:16px 18px;background:var(--muted)}.control-box p{font-size:12px;line-height:1.7;margin-bottom:10px}.control-box button{border:2px solid var(--ink);box-shadow:3px 3px 0 var(--ink);background:var(--yellow);padding:9px 12px;font-weight:800;cursor:pointer}.control-box button:disabled{opacity:.55;cursor:wait;box-shadow:none}.control-box button:focus-visible{outline:3px solid #4D7CFE;outline-offset:3px}.control-result{margin-top:12px;font:12px var(--font-mono);overflow-wrap:anywhere}
body:has(.collection-drawer[open]){overflow:hidden}
.resume-confirm{width:min(440px,90vw);margin:auto;padding:24px;border:3px solid var(--ink);box-shadow:6px 6px 0 var(--ink);background:var(--bg);color:var(--ink)}.resume-confirm::backdrop{background:rgba(0,0,0,.45)}.resume-confirm h3{font-size:18px;margin-bottom:12px}.resume-confirm p{font-size:13px;line-height:1.8}.resume-actions{display:flex;justify-content:flex-end;gap:12px;margin-top:20px}.resume-actions button{padding:9px 14px;border:2px solid var(--ink);background:var(--bg);font-weight:800;cursor:pointer}.resume-actions button:last-child{background:var(--yellow)}
@media(max-width:600px){.collection-drawer{width:100vw;padding:14px;border-left:0}.collection-toggle{margin-left:0}}
.collection-head{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;padding:14px 18px;background:var(--yellow);border-bottom:3px solid var(--ink)}
.collection-head h2{font-family:var(--font-title);font-size:17px;font-weight:800;margin:0}
.collection-head span{font:700 11px var(--font-mono)}
.collection-alert{display:flex;gap:12px;align-items:flex-start;padding:18px;border-bottom:2px solid var(--ink);background:#FFF1F4}
.alert-copy{flex:1;min-width:0}.alert-copy strong{font-size:14px}.alert-copy p{font-size:12px;line-height:1.7;margin-top:4px;color:#542934;overflow-wrap:anywhere}
.collection-alert time{font:11px var(--font-mono);color:#542934;white-space:nowrap;padding-top:3px}
.state-tag{display:inline-block;padding:3px 8px;border:2px solid var(--ink);font:700 11px var(--font-mono);white-space:nowrap;background:var(--muted)}
.state-failed{background:#FFDCE7}.state-complete{background:#D9F2E2}.state-partial,.state-retry{background:#FFF0B3}
.collection-overview{display:flex;align-items:center;gap:20px;padding:16px 18px;flex-wrap:wrap}
.coverage-number{font:800 28px var(--font-mono);letter-spacing:-1px}.coverage-number small{font-size:14px;color:#666;letter-spacing:0}
.coverage-copy{flex:1;min-width:200px}.coverage-copy p{font:700 12px var(--font-mono);margin-bottom:7px}
.coverage-track{height:9px;border:2px solid var(--ink);background:var(--muted)}.coverage-fill{height:100%;background:var(--yellow)}
.collection-note{padding:0 18px 16px;font-size:12px;color:#555;line-height:1.7}
.coverage-details{border-top:2px solid var(--ink)}.coverage-details summary{list-style:none;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 18px;font-size:12px;font-weight:800;cursor:pointer;background:var(--muted)}
.coverage-details summary::-webkit-details-marker{display:none}.coverage-details summary::after{content:"＋";font:700 18px var(--font-mono)}.coverage-details[open] summary::after{content:"−"}
.coverage-details summary:hover{background:#FFFBE8}.coverage-details summary:focus-visible{outline:3px solid #4D7CFE;outline-offset:-4px}
.coverage-scroll{overflow-x:auto;max-height:430px}.coverage-table{min-width:750px;text-align:left}.coverage-table th{cursor:default;text-align:left;padding:11px 14px}.coverage-table th:hover{background:var(--muted)}
.coverage-table td{padding:11px 14px;font-size:12px}.coverage-table td:first-child{font-weight:700}.coverage-table .time-cell{font:11px var(--font-mono);white-space:nowrap;color:#555}.coverage-table .row-error{display:block;font-size:11px;line-height:1.6;color:#8A304D;max-width:260px;margin-top:5px}
@media(max-width:600px){.collection-head,.collection-alert,.collection-overview{padding:12px}.collection-alert{flex-wrap:wrap}.collection-alert time{width:100%;padding-left:0}.collection-note{padding:0 12px 12px}.coverage-details summary{padding:12px}.coverage-copy{min-width:160px}.collection-panel{box-shadow:4px 4px 0 var(--ink)}}
</style>
</head>
<body>
<div class="header"><div class="header-inner">
  <div class="brand">🏠 贝壳房源跟踪 · 绍兴越城</div>
  <div class="meta">
    <div class="stat">数据日期 <b>${payload.date}</b></div>
    ${stats}
     <div class="stat">在跟小区 <b>${payload.totals.communities}</b></div>
     <button type="button" class="collection-toggle" id="collection-open" aria-haspopup="dialog" aria-controls="collection-drawer">采集详情 · ${payload.pause ? "已暂停" : `${completeCount}/${coverage.length}`}</button>
  </div>
  ${summary}
</div></div>
  <div class="container">
   <dialog class="collection-drawer" id="collection-drawer" aria-labelledby="drawer-title">
   <div class="drawer-top"><h2 id="drawer-title">采集详情</h2><button type="button" class="drawer-close" id="collection-close" autofocus>关闭</button></div>
   <section class="collection-panel" aria-label="采集状态">
     <header class="collection-head"><h2>采集状态</h2><span>工作日 10:00–22:00 · 北京时间</span></header>
     ${banner}
     ${payload.verification ? `<div class="collection-alert" role="status"><span class="state-tag state-${payload.verification.ok ? "complete":"failed"}">手动验证${payload.verification.ok ? "成功":"失败"}</span><div class="alert-copy"><strong>${escapeHtmlText(payload.verification.name)}</strong><p>${escapeHtmlText(payload.verification.ok ? `HTTP ${payload.verification.httpStatus} · 页面解析 ${payload.verification.parsedCount} 套 · 符合条件 ${payload.verification.matchedCount} 套 · ${payload.verification.complete ? "完整":"部分数据"}` : `${payload.verification.code}：${payload.verification.error}`)}；本次实际请求 ${payload.verification.requests} 次。验证不会自动恢复定时采集。</p></div><time>${escapeHtmlText(formatTime(payload.verification.at))}</time></div>`:""}
     <div class="collection-overview"><div class="coverage-number">${completeCount}<small> / ${coverage.length} 小区</small></div><div class="coverage-copy"><p>${escapeHtmlText(payload.progress || "等待采集")}</p><div class="coverage-track" role="progressbar" aria-label="小区完整更新进度" aria-valuemin="0" aria-valuemax="${coverage.length || 1}" aria-valuenow="${completeCount}"><div class="coverage-fill" style="width:${coverage.length ? completeCount/coverage.length*100:0}%"></div></div></div></div>
     <p class="collection-note">未完成的小区保留历史数据及原始时间；仅对两次均完整的采集结果计算变化。</p>
     <div class="control-box"><p>人工确认登录或安全验证已处理后，可恢复后续定时采集。此操作需登录，由 Mac 接收执行，不立即抓取房源。</p><button type="button" id="resume-collection">恢复定时采集</button><div class="control-result" id="control-result" role="status" aria-live="polite">打开抽屉后检查 Mac 接收状态。</div></div>
     <details class="coverage-details"><summary>查看 ${coverage.length} 个小区的更新明细</summary><div class="coverage-scroll"><table class="coverage-table"><thead><tr><th scope="col">小区</th><th scope="col">预算</th><th scope="col">状态</th><th scope="col">本次采集时间</th><th scope="col">沿用数据来源时间</th></tr></thead><tbody>${coverage.map(c=>`<tr><td>${escapeHtmlText(c.name)}</td><td>≤${c.priceMax}万</td><td><span class="state-tag state-${c.complete ? "complete" : ["failed","partial","retry"].includes(c.status) ? c.status : "pending"}">${escapeHtmlText(c.complete ? "完整更新" : statusLabels[c.status] || "待采集")}</span>${c.error ? `<span class="row-error">${escapeHtmlText(c.error)}</span>`:""}</td><td class="time-cell">${escapeHtmlText(formatTime(c.fetchedAt))}</td><td class="time-cell">${escapeHtmlText(formatTime(!c.complete ? c.previousFetchedAt : null))}</td></tr>`).join("")}</tbody></table></div></details>
   </section>
   </dialog>
   <dialog class="resume-confirm" id="resume-confirm" aria-labelledby="resume-title"><h3 id="resume-title">恢复定时采集？</h3><p>确认已人工处理登录或安全验证。Mac 接收成功后恢复后续正常窗口，不立即抓取房源。</p><form method="dialog" class="resume-actions"><button value="cancel" autofocus>取消</button><button value="confirm">确认恢复</button></form></dialog>
  <div class="sect-title">${changesTitle}</div>
  <div class="chg-grid">${render(payload.changes)}</div>
   <div class="sect-title">房源观察（不限户型 · 默认≤99万 · 指定小区≤75/105万）</div>
  <div id="groups"></div>
</div>
<div class="footer">数据来源 sx.ke.com（贝壳）· 工作日10:00–21:30分时采集，22:00汇总；周末保留，周一对比最近工作日 · 电梯按总层数≥7推断<br>页面生成 ${payload.fetchedAt} · 未更新数据不代表今日观察；列表归属未经新增详情核验，房源状态以贝壳为准；只对两日均完整的小区计算变化</div>
<script id="payload" type="application/json">${jsonForScript(payload)}</script>
<script>
(function(){
   var payload = JSON.parse(document.getElementById("payload").textContent);
   var drawer = document.getElementById("collection-drawer");
   var openButton = document.getElementById("collection-open");
   openButton.addEventListener("click", function(){ drawer.showModal(); checkControl(); });
   document.getElementById("collection-close").addEventListener("click", function(){ drawer.close(); });
   drawer.addEventListener("click", function(event){ if(event.target === drawer){var rect=drawer.getBoundingClientRect();if(event.clientX<rect.left || event.clientX>rect.right || event.clientY<rect.top || event.clientY>rect.bottom) drawer.close();} });
   drawer.addEventListener("close", function(){openButton.focus();});
   var controlTimer=null;
    var controlButton=document.getElementById("resume-collection");
    var controlHelp=controlButton && controlButton.parentElement.querySelector('p');
    if(controlHelp) controlHelp.textContent='先在 Mac Chrome 登录贝壳；点击恢复后自动同步浏览器登录态，同步成功才恢复定时采集，不立即抓取房源。';
   var controlResult=document.getElementById("control-result");
   var controlUrl="/ai/api/tasks/beike-control";
   function showControl(data){
     var command=data.command;
     var labels={pending:"等待 Mac 接收（10分钟内有效）",running:"Mac 执行中；若长时间无回执，请人工检查，不自动重跑",succeeded:"Mac 已恢复：等待下一正常采集窗口，不立即抓取",failed:"恢复失败",expired:"指令已过期，未执行"};
     controlResult.textContent=(command ? labels[command.status] || "未知指令状态" : "尚无恢复指令")+(command && command.error ? "："+command.error:"")+(data.lastMacSeenAt ? " · Mac 最近连接："+new Date(data.lastMacSeenAt).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai"}):" · 尚未收到 Mac 连接");
      controlButton.disabled=!!command && ["pending","running"].includes(command.status);
      if(command && command.status==="succeeded" && (!payload.pause || Date.parse(command.finishedAt)>Date.parse(payload.pause.at))){
        openButton.textContent="采集详情 · 等待定时窗口";
        var alert=drawer.querySelector('.collection-panel > .collection-alert');
        if(payload.pause && alert){alert.querySelector('.state-tag').textContent="已恢复";alert.querySelector('strong').textContent="等待下一正常采集窗口";alert.querySelector('p').textContent="Mac 已确认恢复，不立即抓取。";}
      }
   }
   async function checkControl(){
     if(!drawer.open)return;
     try{
       var response=await fetch(controlUrl,{cache:"no-store"});
       if(response.status===401){controlResult.textContent="请先登录后再恢复采集。";controlButton.disabled=false;return;}
       var data=await response.json();if(!response.ok || !data.ok)throw new Error(data.error || "状态读取失败");
       showControl(data);
      }catch(error){console.error("[beike-control] status failed",error.message);controlResult.textContent=error.message;}
     finally{clearTimeout(controlTimer);if(drawer.open)controlTimer=setTimeout(checkControl,5000);}
   }
   drawer.addEventListener("close",function(){clearTimeout(controlTimer);});
   var confirmDialog=document.getElementById("resume-confirm");
   controlButton.addEventListener("click",function(){confirmDialog.returnValue="cancel";confirmDialog.showModal();});
   confirmDialog.addEventListener("close",async function(){
     controlButton.focus();
     if(confirmDialog.returnValue!=="confirm")return;
     controlButton.disabled=true;
     controlResult.textContent="正在提交恢复指令…";
     console.info("[beike-control] resume requested");
     try{
       var response=await fetch(controlUrl,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"resume"})});
       if(response.status===401){location.href="/ai/login";return;}
       var data=await response.json();if(!response.ok || !data.ok)throw new Error(data.error || "提交失败");
        console.info("[beike-control] queued",data.command && data.command.id,data.command && data.command.status);showControl(data);checkControl();
      }catch(error){console.error("[beike-control] submit failed",error.message);controlResult.textContent="恢复未提交："+error.message;controlButton.disabled=false;}
   });

  function renderGroups(containerId, groups) {
    var el = document.getElementById(containerId);
    if (!groups.length) {
      el.innerHTML = '<div class="empty-all">当前筛选条件下暂无在售房源</div>';
      return;
    }
    groups.forEach(function(g){
    var div = document.createElement("div");
    div.className = "group";
    div.style.setProperty("--gc", theme(g.key).color);
    div.style.setProperty("--gs", theme(g.key).soft);
    var head = document.createElement("div");
    head.className = "group-head";
    head.innerHTML = '<span class="g-label">' + esc(g.label) + '</span><span class="g-n">' + g.count + ' 套 · ' + g.communities.length + ' 个小区</span><span style="margin-left:auto;font-size:12px">点击折叠</span>';
    var body = document.createElement("div");
    head.onclick = function(){ body.style.display = body.style.display === "none" ? "" : "none"; };
    if (!g.communities.length) {
      body.innerHTML = '<div style="padding:22px;font-family:var(--font-mono);font-size:13px;color:#999;text-align:center">当前筛选条件下暂无在售房源</div>';
    }
    g.communities.forEach(function(c){
      var comm = document.createElement("div");
      comm.className = "community";
      var commHead = document.createElement("div");
      commHead.className = "comm-head";
      commHead.innerHTML = esc(c.name) + ' <span class="c-n">' + c.houses.length + ' 套</span>';
      var tblBox = document.createElement("div");
      commHead.onclick = function(){ tblBox.style.display = tblBox.style.display === "none" ? "" : "none"; };
      comm.appendChild(commHead);
      comm.appendChild(tblBox);
      tblBox.appendChild(buildTable(c.houses));
      body.appendChild(comm);
    });
    div.appendChild(head);
    div.appendChild(body);
    el.appendChild(div);
    });
  }

  renderGroups("groups", payload.groups);
  function buildTable(houses){
    var cols = [
      ["房源", "title", null],
      ["总价", "totalPrice", "num"],
      ["单价", "unitPrice", "num"],
      ["户型", "layout", null],
      ["面积", "size", "num"],
      ["楼层", "floor", null],
      ["电梯", "elevator", null],
      ["朝向", "orientation", null],
      ["标签", "tags", null],
      ["关注", "follows", "num"],
       ["发布", "publishText", null],
       ["采集时间", "observedAt", null],
      ["跟踪", "days", "num"],
      ["", "link", null]
    ];
    var table = document.createElement("table");
    var thead = document.createElement("thead");
    var tr = document.createElement("tr");
    var sortState = {};
    cols.forEach(function(col){
      var th = document.createElement("th");
      th.innerHTML = esc(col[0]) + ' <span class="arrow"></span>';
      th.onclick = function(){
        var key = col[1];
        sortState.key = key; sortState.asc = sortState.key === key && !sortState.asc;
        renderRows();
      };
      tr.appendChild(th);
    });
    thead.appendChild(tr);
    table.appendChild(thead);
    var tbody = document.createElement("tbody");
    table.appendChild(tbody);
    function val(h, key){
      if (key === "floor") return (h.floorLevel || "") + (h.totalFloors ? "(共" + h.totalFloors + "层)" : "");
      return h[key];
    }
    function cmp(a, b, key){
      var va = val(a, key), vb = val(b, key);
      var na = parseFloat(va), nb = parseFloat(vb);
      if (!isNaN(na) && !isNaN(nb) && (key !== "publishText")) return na - nb;
      return String(va == null ? "" : va).localeCompare(String(vb == null ? "" : vb), "zh");
    }
    function renderRows(){
      if (sortState.key) {
        houses.sort(function(a, b){
          var r = cmp(a, b, sortState.key);
          return sortState.asc ? r : -r;
        });
      }
      var ths = tr.querySelectorAll("th");
      cols.forEach(function(col, i){
        ths[i].querySelector(".arrow").textContent = sortState.key === col[1] ? (sortState.asc ? "▲" : "▼") : "";
      });
      tbody.innerHTML = "";
      houses.forEach(function(h){
        var trr = document.createElement("tr");
        cols.forEach(function(col){
          var td = document.createElement("td");
          if (col[2]) td.className = col[2];
          var key = col[1];
          if (key === "title") {
            td.innerHTML = '<a class="title-link" href="' + esc(h.url) + '" target="_blank" rel="noopener" title="' + esc(h.title) + '">' + (h.reappeared ? '<span class="re-badge">重新上架</span> ' : '') + esc(h.title) + '</a>';
          } else if (key === "totalPrice") {
            td.innerHTML = '<span class="total">' + h.totalPrice + '</span>';
          } else if (key === "unitPrice") {
            td.textContent = fmtNum(h.unitPrice);
           } else if (key === "observedAt") {
             td.textContent = h.observedAt ? new Date(h.observedAt).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai",hour12:false}) : "历史数据（时间未记录）";
           } else if (key === "floor") {
            td.textContent = (h.floorLevel || "—") + (h.totalFloors ? " 共" + h.totalFloors + "层" : "");
          } else if (key === "tags") {
            td.innerHTML = (h.tags || []).map(function(t){ return '<span class="tagchip">' + esc(t) + "</span>"; }).join("") || "—";
          } else if (key === "days") {
            if (h.days == null) { td.textContent = "今天"; }
            else {
              td.innerHTML = '<span class="dayschip' + (h.days >= 30 ? " old" : "") + '">' + h.days + "天</span>";
              if (h.priceChanges > 0) td.innerHTML += ' <span class="tagchip">变价×' + h.priceChanges + "</span>";
            }
          } else if (key === "link") {
            td.innerHTML = '<a class="beike-link" href="' + esc(h.url) + '" target="_blank" rel="noopener">贝壳↗</a>';
          } else {
            td.textContent = val(h, key) != null && val(h, key) !== "" ? val(h, key) : "—";
          }
          trr.appendChild(td);
        });
        tbody.appendChild(trr);
      });
    }
    renderRows();
    return table;
  }
  function theme(key){
    var map = {
      donghu: { color: "#4D7CFE", soft: "#D6E4FF" },
      gaobu: { color: "#16A34A", soft: "#D9F2E2" },
      didang: { color: "#FF5C8A", soft: "#FFDCE7" },
      lianghu: { color: "#8B5CF6", soft: "#E8DEFF" }
    };
    return map[key] || { color: "#111", soft: "#eee" };
  }
  function esc(s){
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function fmtNum(n){
    return n == null ? "—" : Number(n).toLocaleString("zh-CN");
  }
})();
</script>
</body>
</html>`;
}

/**
 * 生成仪表盘
 * @param {object} args { date, fetchedAt, houses, changes, groupLabels, baselineDate, status }
 */
export function generateDashboard(args) {
  const payload = buildPayload(args);
  fs.mkdirSync(path.dirname(DASHBOARD_FILE), { recursive: true });
  fs.writeFileSync(DASHBOARD_FILE, buildHtml(payload), "utf-8");
  return DASHBOARD_FILE;
}

/** 占位首页（首次生成前） */
export function writePlaceholder() {
  const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>贝壳房源跟踪</title>
<style>body{font-family:-apple-system,'PingFang SC',sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#F5F5F5}
.box{border:3px solid #000;box-shadow:8px 8px 0 #000;background:#fff;padding:40px 60px;text-align:center}
h1{font-size:22px;margin-bottom:10px}p{color:#666;font-size:14px}</style></head>
<body><div class="box"><h1>🏠 贝壳房源跟踪 · 绍兴越城</h1><p>尚未生成数据，首次执行任务后此处展示房源清单</p></div></body></html>`;
  fs.writeFileSync(DASHBOARD_FILE, html, "utf-8");
}
