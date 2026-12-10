import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import type { MerchantStore } from "../merchant-takeout/lib/types";
import { simpleProduct } from "./fixtures";

// 隔离真实店铺数据（先设 env 再动态 import，与 store 测试同套路）
process.env.MERCHANT_TAKEOUT_DIR = mkdtempSync(path.join(tmpdir(), "merchant-takeout-advisor-"));
process.env.MERCHANT_TAKEOUT_ADVISOR_DIR = mkdtempSync(path.join(tmpdir(), "merchant-takeout-advisor-conv-"));

const { createStore, writeStore } = await import("../merchant-takeout/lib/store");
const { validateAdvisorRequest, buildAdvisorContext, ADVISOR_MAX_MESSAGE_LEN } = await import(
  "../merchant-takeout/lib/advisor"
);
const { createAdvisorHandlers, advisorStream } = await import("../merchant-takeout/server/advisor");

test.after(() => {
  rmSync(process.env.MERCHANT_TAKEOUT_DIR!, { recursive: true, force: true });
  rmSync(process.env.MERCHANT_TAKEOUT_ADVISOR_DIR!, { recursive: true, force: true });
});

test("validateAdvisorRequest：消息非空且 ≤1000 字，其余 400", () => {
  assert.equal(validateAdvisorRequest({ message: "我的定价合理吗" }).ok, true);
  assert.equal(validateAdvisorRequest({}).ok, false);
  assert.equal(validateAdvisorRequest({ message: "   " }).ok, false);
  const tooLong = "好".repeat(ADVISOR_MAX_MESSAGE_LEN + 1);
  const r = validateAdvisorRequest({ message: tooLong });
  assert.equal(r.ok, false);
});

test("buildAdvisorContext：空店铺不抛错，含关卡进度与数据不足降级", () => {
  const s = createStore("空店");
  const ctx = buildAdvisorContext(s);
  assert.ok(ctx.includes("关卡进度"), "应包含关卡进度");
  assert.ok(ctx.includes("第1关"), "应列出缺失关卡");
  assert.ok(ctx.length > 100, "上下文应有实质内容");
  // 不完整数据不抛错（年度测算降级）
  assert.ok(typeof ctx === "string");
});

test("buildAdvisorContext：完整店铺含菜单/价格带/竞店信息", () => {
  const s = createStore("完整店");
  const p = simpleProduct(s, "p1", "香辣鸡腿饭", 20, 6, 0.05, 1, 1);
  s.products = [p];
  s.baskets = [{ id: "b1", name: "一人食", items: [{ productId: p.id, quantity: 1 }], orderShare: 100 }];
  s.sales = Array.from({ length: 12 }, (_, i) => ({
    monthIndex: i + 1, calendarMonth: `2027-${String(i + 1).padStart(2, "0")}`,
    naturalOrders: 800 + i * 10, promotionBudget: 0, promotionOrders: 0,
    activities: null, naturalOrdersReference: null,
  }));
  s.locations = [{
    id: "l1", name: "店", address: "", lng: 120, lat: 30, deliveryRadius: 3,
    poi: [], poiStats: null, competitors: "", selected: true,
    competitorList: [
      { id: "c1", name: "竞店A", distance: 0.4, category: "快餐", monthlyOrders: 2000, avgTicket: 22, rating: 4.6, activities: "", hours: "", note: "", hotProducts: [
        { id: "h1", name: "鸡腿饭", actualPrice: 18.8, monthlySales: 1200, note: "" },
        { id: "h2", name: "双拼饭", actualPrice: 25, monthlySales: 900, note: "" },
        { id: "h3", name: "小食拼盘", actualPrice: 15, monthlySales: 800, note: "" },
      ] },
      { id: "c2", name: "竞店B", distance: 0.6, category: "快餐", monthlyOrders: 1500, avgTicket: 20, rating: 4.4, activities: "", hours: "", note: "", hotProducts: [
        { id: "h4", name: "炸鸡桶", actualPrice: 30, monthlySales: 700, note: "" },
        { id: "h5", name: "鸡翅", actualPrice: 12, monthlySales: 600, note: "" },
        { id: "h6", name: "薯条", actualPrice: 9, monthlySales: 500, note: "" },
      ] },
    ],
    costs: { annualRent: 96000, rentPaymentMonths: 3, deposit: 24000, depositRefundable: true, transferFee: 0, propertyFee: 300, agencyFee: 0, renovation: 50000, waterPrice: 4, waterUsage: 20, electricityPrice: 1, electricityUsage: 2000, gasPrice: 3, gasUsage: 100, area: 30, floor: "1F", pickupConvenience: "", conditions: "" },
  }];
  const written = writeStore(s);
  const ctx = buildAdvisorContext(written);
  assert.ok(ctx.includes("香辣鸡腿饭"), "应包含菜单");
  assert.ok(ctx.includes("价格带"), "应包含价格带");
  assert.ok(ctx.includes("竞店A"), "应包含竞店");
  assert.ok(ctx.includes("鸡腿饭"), "应包含竞店热销");
});

const failModel = () => {
  throw new Error("no model");
};

function makeReq(body: unknown, method = "POST", url = "http://localhost/api/tools/merchant-takeout/advisor"): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { "content-type": "application/json" },
    body: method === "GET" || method === "DELETE" ? undefined : JSON.stringify(body),
  });
}

/** 读取 SSE 响应全文（data: 行流） */
async function sseText(res: Response): Promise<string> {
  return res.text();
}

test("advisor 流取消会 return 生成器并执行 finally", async () => {
  let released = false;
  async function* pending(signal: AbortSignal): AsyncGenerator<string, string, void> {
    try {
      yield "首段";
      await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
      return "";
    } finally {
      released = true;
    }
  }
  const { response, completion } = advisorStream((signal) => pending(signal), () => {
    throw new Error("取消后不应落盘");
  });
  const reader = response.body!.getReader();
  await reader.read();
  await reader.cancel();
  await completion;
  assert.equal(released, true);
});

test("GET advisor：缺店 404；空会话返回空消息数组", async () => {
  const handlers = createAdvisorHandlers(failModel);
  const notFound = await handlers.GET(makeReq(null, "GET", "http://localhost/api/tools/merchant-takeout/advisor?storeId=not-a-uuid"));
  assert.equal(notFound.status, 404);

  const s = createStore("会话店");
  const empty = await handlers.GET(makeReq(null, "GET", `http://localhost/api/tools/merchant-takeout/advisor?storeId=${s.id}`));
  const data = await empty.json();
  assert.equal(empty.status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.conversation, null);
});

test("POST advisor 流式：模型失败发 error 事件（HTTP 200 SSE）且不写半条消息", async () => {
  const handlers = createAdvisorHandlers(failModel);
  const s = createStore("失败店");

  const checkupFail = await handlers.POST(makeReq({ storeId: s.id, action: "checkup" }));
  assert.equal(checkupFail.status, 200);
  assert.match(checkupFail.headers.get("content-type") || "", /text\/event-stream/);
  const checkupBody = await sseText(checkupFail);
  assert.match(checkupBody, /"type":"error"/, "应有 error 事件");
  const get1 = await handlers.GET(makeReq(null, "GET", `http://localhost/api/tools/merchant-takeout/advisor?storeId=${s.id}`));
  assert.equal((await get1.json()).conversation, null, "体检失败不应写入任何消息");

  const chatFail = await handlers.POST(makeReq({ storeId: s.id, message: "你好" }));
  assert.equal(chatFail.status, 200);
  const chatBody = await sseText(chatFail);
  assert.match(chatBody, /"type":"error"/);
  const get2 = await handlers.GET(makeReq(null, "GET", `http://localhost/api/tools/merchant-takeout/advisor?storeId=${s.id}`));
  assert.equal((await get2.json()).conversation, null, "对话失败不应写入用户半条消息");
});

test("POST advisor：非法消息仍 JSON 400；checkup 幂等（非空会话直接 done 事件）", async () => {
  const handlers = createAdvisorHandlers(failModel);
  const s = createStore("校验店");

  const bad = await handlers.POST(makeReq({ storeId: s.id, message: "" }));
  assert.equal(bad.status, 400);
  assert.match(bad.headers.get("content-type") || "", /application\/json/);

  // 非空会话 + checkup → SSE 立即 done（不调模型，failModel 不应触发 error）
  const { appendAdvisorExchange } = await import("../merchant-takeout/lib/advisor-store");
  appendAdvisorExchange(s.id, { assistant: "已有体检结论" });
  const again = await handlers.POST(makeReq({ storeId: s.id, action: "checkup" }));
  assert.equal(again.status, 200);
  const body = await sseText(again);
  assert.match(body, /"type":"done"/, "应直接 done 事件");
  assert.doesNotMatch(body, /"type":"error"/, "不应触发模型");
  assert.match(body, /已有体检结论/);
});

test("DELETE advisor：清空会话", async () => {
  const handlers = createAdvisorHandlers(failModel);
  const s = createStore("清空店");
  const { appendAdvisorExchange } = await import("../merchant-takeout/lib/advisor-store");
  appendAdvisorExchange(s.id, { assistant: "历史" });

  const res = await handlers.DELETE(makeReq(null, "DELETE", `http://localhost/api/tools/merchant-takeout/advisor?storeId=${s.id}`));
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.ok, true);

  const get = await handlers.GET(makeReq(null, "GET", `http://localhost/api/tools/merchant-takeout/advisor?storeId=${s.id}`));
  assert.equal((await get.json()).conversation, null);
});

// ── Markdown 规范化（真实回归样本：未配对 ** / 范围错误的加粗） ──

const { normalizeAdvisorMarkdown } = await import("../merchant-takeout/lib/advisor");

test("normalizeAdvisorMarkdown：修复未配对的 **，不再输出孤立星号", () => {
  const raw = "平均单笔贡献利润为**¥10.76/单（未扣人工固定成本）；中位月食材¥4,820.50**、包装**¥1,940.80**。最差3月为¥3,939.12**。";
  const out = normalizeAdvisorMarkdown(raw);
  assert.equal((out.match(/\*\*/g) || []).length % 2, 0, "加粗标记必须成对");
  assert.ok(!/¥3,939\.12\*\*。?$/.test(out.trim()), "孤立的结尾 ** 应被删除");
});

test("normalizeAdvisorMarkdown：体检编号行自动加粗结论", () => {
  const raw = [
    "1. 资金安全尚可，但应先守住¥10,000.00周转金",
    "依据：开业后现金余额¥21,000.00，周转金安全余量¥11,000.00。",
    "去哪里改：第1关 · 开业资金",
    "2. **单位经济为正**",
    "依据：单笔贡献利润¥10.76/单。",
  ].join("\n");
  const out = normalizeAdvisorMarkdown(raw);
  assert.match(out, /^1\. \*\*资金安全尚可/m, "编号结论应自动加粗");
  assert.match(out, /- \*\*依据：\*\* 开业后/, "依据行应转为子列表粗体标签");
  assert.match(out, /- \*\*去哪里改：\*\* 第1关/, "去哪里改应转为子列表粗体标签");
  assert.doesNotMatch(out, /2\. \*\*\*\*/, "已加粗的结论不重复包一层");
  assert.equal((out.match(/\*\*/g) || []).length % 2, 0);
});

test("normalizeAdvisorMarkdown：普通对话原样保留（不误伤已合法内容）", () => {
  const raw = "**结论**：先提价 2 元。\n\n- 分点一\n- 分点二\n";
  assert.equal(normalizeAdvisorMarkdown(raw), raw.trim());
});

test("normalizeAdvisorMarkdown：子列表内的 依据/去哪里改 也转粗体标签", () => {
  const raw = "1. **结论**\n   - 依据：数据 ¥100\n   - 去哪里改：第1关";
  const out = normalizeAdvisorMarkdown(raw);
  assert.match(out, /- \*\*依据：\*\* 数据 ¥100/, "子列表依据应转粗体");
  assert.match(out, /- \*\*去哪里改：\*\* 第1关/, "子列表去哪里改应转粗体");
});

test("normalizeAdvisorMarkdown：跨大段加粗（>60字）被拆掉", () => {
  const longText = "这是一段非常长的加粗文字".repeat(6); // 72 字 > 60
  const raw = `前文 **${longText}** 后文`;
  const out = normalizeAdvisorMarkdown(raw);
  assert.ok(!out.includes(`**${longText}**`), "超长加对应被移除");
  assert.ok(out.includes(longText), "内容本身保留");
});

test("normalizeAdvisorMarkdown：行内多个 ** 逐行修复", () => {
  // 行内有 3 个 **（奇数）：最后一个孤立
  const raw = "值**¥100**和**¥200**以及**¥300";
  const out = normalizeAdvisorMarkdown(raw);
  assert.equal((out.match(/\*\*/g) || []).length % 2, 0, "该行必须成对");
  assert.ok(!out.endsWith("**"), "不应以孤立 ** 结尾");
});
