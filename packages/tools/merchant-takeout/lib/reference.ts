/**
 * 外卖开店模拟器 — 关键字段参考值与证据层
 * 纯函数、无副作用、不读环境、不调网络/LLM。联网校正与 AI 预测由调用方注入结果。
 * 参考助手绝不自动改业务数据：只有显式「采用参考值 / 用户手工输入」才写入。
 * 证据层不参与财务计算，计算引擎零改动。
 */
import type {
  MerchantStore,
  EvidenceTarget,
  FieldEvidence,
  ReferenceRange,
  CityTier,
  EvidenceSource,
  StoreLocation,
} from "./types";

const CITY_COEF: Record<CityTier, number> = {
  "tier-1": 1.35,
  "new-tier-1": 1.15,
  "tier-2-3": 1.0,
  "tier-4-5": 0.8,
};

const TIER_1 = ["北京", "上海", "广州", "深圳"];
const NEW_TIER_1 = [
  "成都", "杭州", "重庆", "武汉", "西安", "苏州", "天津", "南京",
  "长沙", "郑州", "东莞", "青岛", "沈阳", "宁波", "昆明",
];

/** 城市档位推断：只可靠识别一线/新一线，其余默认二三线（不做区县级伪精度） */
export function inferCityTier(city: string): CityTier {
  const c = city.trim();
  if (TIER_1.some((x) => c.includes(x))) return "tier-1";
  if (NEW_TIER_1.some((x) => c.includes(x))) return "new-tier-1";
  return "tier-2-3";
}

type CategoryGroup = "drink" | "bbq" | "fast-food";

function categoryGroup(category: string): CategoryGroup {
  if (["奶茶饮品", "咖啡烘焙"].includes(category)) return "drink";
  if (["烧烤夜宵", "麻辣烫冒菜"].includes(category)) return "bbq";
  return "fast-food";
}

function selectedLocation(store: MerchantStore): StoreLocation | null {
  return store.locations.find((l) => l.selected) ?? store.locations[0] ?? null;
}

function storeArea(store: MerchantStore): number {
  return selectedLocation(store)?.costs?.area || 0;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

function range(low: number, mid: number, high: number, unit: string, basis: string, store: MerchantStore, extra: Partial<ReferenceRange> = {}): ReferenceRange {
  return {
    low: r2(low),
    mid: r2(mid),
    high: r2(high),
    unit,
    basis,
    cityTier: inferCityTier(store.profile.city || ""),
    category: store.profile.category || "",
    presetVersion: "2026-12-v1",
    sourceUrls: [],
    ...extra,
  };
}

/** 返回某字段的参考区间（本地预设；联网/AI 结果由调用方覆盖后传入 applyReference） */
export function resolveReference(store: MerchantStore, target: EvidenceTarget): ReferenceRange | null {
  const tier = inferCityTier(store.profile.city || "");
  const coef = CITY_COEF[tier];
  const group = categoryGroup(store.profile.category || "");
  const area = storeArea(store);
  const extra: Partial<ReferenceRange> = {};

  if (target === "costs:monthlyFixed:utilities") {
    const [l, m, h] = group === "drink" ? [18, 30, 45] : [25, 40, 60];
    extra.area = area;
    return range(l, m, h, "元/㎡/月", `参考${store.profile.category || "同类"}档口水电燃气均摊`, store, extra);
  }
  if (target === "costs:oneTime:renovation") {
    extra.area = area;
    return range(800 * coef, 1300 * coef, 2200 * coef, "元/㎡", "参考同城同类简装档口", store, extra);
  }
  if (target === "costs:oneTime:equipment") {
    const [l, m, h] = group === "drink" ? [40000, 90000, 160000] : [50000, 100000, 180000];
    return range(l, m, h, "元", `参考${store.profile.category || "同类"}后厨设备配置`, store);
  }
  if (target === "platform:commissionRate") {
    return range(5, 8, 12, "%", "淘宝闪购扣点兜底，优先采用联网规则", store);
  }
  if (target === "platform:merchantDeliveryFee") {
    return range(0, 2, 5, "元/单", "商家承担配送费兜底，优先采用联网规则", store);
  }
  if (target.startsWith("location:")) {
    const loc = selectedLocation(store);
    extra.area = area;
    if (loc) extra.locationId = loc.id;
    return range(35 * coef, 65 * coef, 100 * coef, "元/㎡/月", "参考同城同类档口租金", store, extra);
  }
  if (target.startsWith("staff:")) {
    return range(4000 * coef, 5500 * coef, 7000 * coef, "元/月", "参考同城同类岗位薪资", store);
  }
  if (target.endsWith(":ingredientCost")) {
    const [l, m, h] = group === "drink" ? [18, 25, 32] : group === "bbq" ? [32, 40, 48] : [28, 35, 42];
    return range(l, m, h, "%", `参考${store.profile.category || "同类"}食材成本率`, store);
  }
  if (target.endsWith(":lossRate")) {
    const [l, m, h] = group === "bbq" ? [5, 8, 12] : [3, 5, 8];
    return range(l, m, h, "%", `参考${store.profile.category || "同类"}损耗率`, store);
  }
  if (target.startsWith("sales:") && target.endsWith(":promotionCostPerOrder")) {
    return range(2, 5, 10, "元/新增订单", "参考同城外卖获客成本", store);
  }
  return null; // naturalOrders / promotionBudget 由 AI 预测提供，不提供本地预设
}

function locationId(target: EvidenceTarget, prefix: "location" | "staff" | "product"): string | null {
  if (target.startsWith(`${prefix}:`)) {
    const rest = target.slice(prefix.length + 1);
    const idx = rest.lastIndexOf(":");
    return idx >= 0 ? rest.slice(0, idx) : null;
  }
  return null;
}

function salesMonth(target: EvidenceTarget): number | null {
  const m = target.match(/^sales:([1-4]):/);
  return m ? Number(m[1]) : null;
}

function productById(store: MerchantStore, id: string) {
  return store.products.find((p) => p.id === id) ?? null;
}

function setStaffSalary(store: MerchantStore, id: string, value: number): MerchantStore {
  const base = store.staffing.base.map((m) => (m.id === id ? { ...m, monthlySalary: value } : m));
  const tiers = store.staffing.tiers.map((t) => ({
    ...t,
    members: t.members.map((m) => (m.id === id ? { ...m, monthlySalary: value } : m)),
  }));
  return { ...store, staffing: { base, tiers } };
}

/** 把具体数值写入对应业务字段（不可变）；无业务字段的目标（如获客成本）返回原对象 */
export function setBusinessValue(store: MerchantStore, target: EvidenceTarget, value: number): MerchantStore {
  if (target === "costs:monthlyFixed:utilities") {
    return { ...store, costs: { ...store.costs, monthlyFixed: { ...store.costs.monthlyFixed, utilities: value } } };
  }
  if (target === "costs:oneTime:renovation") {
    return { ...store, costs: { ...store.costs, oneTime: { ...store.costs.oneTime, renovation: value } } };
  }
  if (target === "costs:oneTime:equipment") {
    return { ...store, costs: { ...store.costs, oneTime: { ...store.costs.oneTime, equipment: value } } };
  }
  if (target === "platform:commissionRate") {
    return { ...store, platformRules: { ...store.platformRules, commissionRate: value } };
  }
  if (target === "platform:merchantDeliveryFee") {
    return { ...store, platformRules: { ...store.platformRules, merchantDeliveryFee: value } };
  }
  const locId = locationId(target, "location");
  if (locId) {
    return {
      ...store,
      locations: store.locations.map((l) => (l.id === locId ? { ...l, costs: { ...l.costs, annualRent: value } } : l)),
    };
  }
  const staffId = locationId(target, "staff");
  if (staffId) return setStaffSalary(store, staffId, value);
  const prodId = locationId(target, "product");
  if (prodId) {
    const field = target.endsWith(":lossRate") ? "lossRate" : "ingredientCost";
    return {
      ...store,
      products: store.products.map((p) => (p.id === prodId ? { ...p, [field]: value } : p)),
    };
  }
  const month = salesMonth(target);
  if (month) {
    const field = target.endsWith(":naturalOrders") ? "naturalOrders" : target.endsWith(":promotionBudget") ? "promotionBudget" : null;
    if (!field) return store;
    const exists = store.sales.some((s) => s.monthIndex === month);
    const sales = exists
      ? store.sales.map((s) => (s.monthIndex === month ? { ...s, [field]: value } : s))
      : [...store.sales, { monthIndex: month, naturalOrders: 0, promotionBudget: 0, promotionOrders: 0, [field]: value }];
    return { ...store, sales };
  }
  return store;
}

/** 读取某目标当前业务值（无业务字段/实体缺失返回 null） */
export function getBusinessValue(store: MerchantStore, target: EvidenceTarget): number | null {
  if (target === "costs:monthlyFixed:utilities") return store.costs.monthlyFixed.utilities;
  if (target === "costs:oneTime:renovation") return store.costs.oneTime.renovation;
  if (target === "costs:oneTime:equipment") return store.costs.oneTime.equipment;
  if (target === "platform:commissionRate") return store.platformRules.commissionRate ?? null;
  if (target === "platform:merchantDeliveryFee") return store.platformRules.merchantDeliveryFee ?? null;
  const locId = locationId(target, "location");
  if (locId) return store.locations.find((l) => l.id === locId)?.costs?.annualRent ?? null;
  const staffId = locationId(target, "staff");
  if (staffId) {
    const all = [...store.staffing.base, ...store.staffing.tiers.flatMap((t) => t.members)];
    return all.find((m) => m.id === staffId)?.monthlySalary ?? null;
  }
  const prodId = locationId(target, "product");
  if (prodId) {
    const p = productById(store, prodId);
    if (!p) return null;
    return target.endsWith(":lossRate") ? p.lossRate : p.ingredientCost;
  }
  const month = salesMonth(target);
  if (month) {
    const s = store.sales.find((x) => x.monthIndex === month);
    if (!s) return null;
    if (target.endsWith(":naturalOrders")) return s.naturalOrders;
    if (target.endsWith(":promotionBudget")) return s.promotionBudget;
    if (target.endsWith(":promotionCostPerOrder")) return (s.promotionOrders || 0) > 0 ? (s.promotionBudget || 0) / s.promotionOrders : null;
  }
  return null;
}

/** 把业务实际值换算回参考区间单位（用于子弹图定位当前值）；上下文不足返回 null */
export function getComparableReferenceValue(store: MerchantStore, target: EvidenceTarget): number | null {
  const value = getBusinessValue(store, target);
  if (value === null) return null;
  if (target.startsWith("location:")) {
    const area = storeArea(store);
    if (area <= 0) return null;
    return value / 12 / area; // 年租金 → 元/㎡/月
  }
  if (target === "costs:monthlyFixed:utilities") {
    const area = storeArea(store);
    if (area <= 0) return null;
    return value / area;
  }
  if (target === "costs:oneTime:renovation") {
    const area = storeArea(store);
    if (area <= 0) return null;
    return value / area;
  }
  if (target.endsWith(":ingredientCost")) {
    const id = locationId(target, "product");
    const p = id ? productById(store, id) : null;
    if (!p || p.price <= 0) return null;
    return (value / p.price) * 100;
  }
  if (target.endsWith(":lossRate") || target === "platform:commissionRate") {
    return value * 100;
  }
  return value; // 工资 / 设备 / 配送费 / 获客成本 原单位
}

/** 依据参考区间和店铺上下文换算成实际业务值；上下文不足（如无面积/商品价）返回 null */
export function computeAppliedValue(store: MerchantStore, target: EvidenceTarget, ref: ReferenceRange): number | null {
  if (target === "platform:commissionRate" || target.endsWith(":lossRate")) return ref.mid / 100;
  if (target.endsWith(":ingredientCost")) {
    const id = locationId(target, "product");
    const p = id ? productById(store, id) : null;
    if (!p) return null;
    return r2(p.price * (ref.mid / 100));
  }
  if (target.startsWith("location:")) {
    const area = storeArea(store);
    if (area <= 0) return null;
    return r2(ref.mid * 12 * area);
  }
  if (target === "costs:monthlyFixed:utilities" || target === "costs:oneTime:renovation") {
    const area = storeArea(store);
    if (area <= 0) return null;
    return r2(ref.mid * area);
  }
  return r2(ref.mid); // 设备 / 工资 / 配送费 / 获客成本
}

function withEvidence(store: MerchantStore, target: EvidenceTarget, evidence: FieldEvidence): MerchantStore {
  return { ...store, fieldEvidence: { ...(store.fieldEvidence ?? {}), [target]: evidence } };
}

/** 记录证据（合并进 fieldEvidence），不自动写业务值 */
export function recordEvidence(store: MerchantStore, target: EvidenceTarget, evidence: FieldEvidence): MerchantStore {
  return withEvidence(store, target, evidence);
}

/** 批量确认证据：保留业务值不变，来源改为 user、状态 confirmed（用于「确认 AI 预测 / 确认按 0 测算」） */
export function confirmEvidenceTargets(store: MerchantStore, targets: EvidenceTarget[]): MerchantStore {
  let next = store;
  for (const t of targets) {
    const value = getBusinessValue(next, t);
    next = withEvidence(next, t, {
      source: "user",
      status: "confirmed",
      appliedValue: value ?? undefined,
      confirmedAt: Date.now(),
    });
  }
  return next;
}

/** 用户手工输入：写业务值 + source=user + confirmed */
export function updateByUser(store: MerchantStore, target: EvidenceTarget, value: number): MerchantStore {
  const next = setBusinessValue(store, target, value);
  return withEvidence(next, target, { source: "user", status: "confirmed", appliedValue: value, confirmedAt: Date.now() });
}

/** 采用参考值：写业务值（中位值换算）+ source + confirmed；上下文不足返回 null */
export function applyReference(store: MerchantStore, target: EvidenceTarget, ref: ReferenceRange, source: EvidenceSource = "preset"): MerchantStore | null {
  const value = computeAppliedValue(store, target, ref);
  if (value === null) return null;
  const next = setBusinessValue(store, target, value);
  return withEvidence(next, target, {
    source,
    status: "confirmed",
    appliedValue: value,
    confirmedAt: Date.now(),
    reference: ref,
  });
}

/** 证据是否因上下文（城市/品类/面积/地址）变化而过期；用户实填（无 reference）永不过期 */
export function isEvidenceStale(store: MerchantStore, target: EvidenceTarget, evidence: FieldEvidence): boolean {
  const ref = evidence.reference;
  if (!ref) return false;
  if (ref.cityTier !== inferCityTier(store.profile.city || "")) return true;
  if (ref.category !== (store.profile.category || "")) return true;
  if (ref.locationId) {
    const loc = store.locations.find((l) => l.id === ref.locationId);
    if (!loc) return true;
    if ((ref.area ?? 0) !== (loc.costs?.area ?? 0)) return true;
  }
  return false;
}

/** 枚举当前真实存在的证据目标（实体级动态展开，用于过滤孤儿证据与汇总） */
export function getActiveEvidenceTargets(store: MerchantStore): EvidenceTarget[] {
  const targets: EvidenceTarget[] = [
    "costs:monthlyFixed:utilities",
    "costs:oneTime:renovation",
    "costs:oneTime:equipment",
    "platform:commissionRate",
    "platform:merchantDeliveryFee",
  ];
  for (const l of store.locations) targets.push(`location:${l.id}:annualRent`);
  for (const m of store.staffing.base) if (m.id) targets.push(`staff:${m.id}:monthlySalary`);
  for (const t of store.staffing.tiers) for (const m of t.members) if (m.id) targets.push(`staff:${m.id}:monthlySalary`);
  for (const p of store.products) {
    targets.push(`product:${p.id}:ingredientCost`, `product:${p.id}:lossRate`);
  }
  for (const s of store.sales) {
    const m = s.monthIndex as 1 | 2 | 3 | 4;
    if (m >= 1 && m <= 4) {
      targets.push(`sales:${m}:naturalOrders`, `sales:${m}:promotionBudget`);
      if ((s.promotionOrders || 0) > 0) targets.push(`sales:${m}:promotionCostPerOrder`);
    }
  }
  return targets;
}

export interface EvidenceSummary {
  total: number;
  user: number;
  preset: number;
  web: number;
  ai: number;
  unmarked: number;
  stale: number;
  trust: "high" | "medium" | "low";
  reviewTargets: EvidenceTarget[];
}

/** 数据可信度摘要：低=有未标记/过期；中=已确认但实填+联网<70%；高=无未标记/过期且实填+联网≥70% */
export function getEvidenceSummary(store: MerchantStore): EvidenceSummary {
  const active = getActiveEvidenceTargets(store);
  const evidence = store.fieldEvidence ?? {};
  const summary: EvidenceSummary = {
    total: active.length,
    user: 0,
    preset: 0,
    web: 0,
    ai: 0,
    unmarked: 0,
    stale: 0,
    trust: "low",
    reviewTargets: [],
  };

  for (const t of active) {
    const ev = evidence[t];
    if (!ev || ev.status !== "confirmed") {
      summary.unmarked += 1;
      summary.reviewTargets.push(t);
      continue;
    }
    if (ev.source === "user") summary.user += 1;
    else if (ev.source === "preset") summary.preset += 1;
    else if (ev.source === "web") summary.web += 1;
    else summary.ai += 1;

    if (isEvidenceStale(store, t, ev)) {
      summary.stale += 1;
      summary.reviewTargets.push(t);
      continue;
    }
    if (ev.source !== "user") summary.reviewTargets.push(t);
  }

  const verifiedRatio = summary.total > 0 ? (summary.user + summary.web) / summary.total : 0;
  if (summary.unmarked > 0 || summary.stale > 0) summary.trust = "low";
  else if (verifiedRatio >= 0.7) summary.trust = "high";
  else summary.trust = "medium";

  return summary;
}

/** AI 采用基准方案后，为四阶段销量/推广/获客成本写入 ai 证据 */
export function applySalesAiEvidence(store: MerchantStore): MerchantStore {
  let next = store;
  for (const s of store.sales) {
    const m = s.monthIndex as 1 | 2 | 3 | 4;
    if (m < 1 || m > 4) continue;
    next = withEvidence(next, `sales:${m}:naturalOrders`, {
      source: "ai", status: "confirmed", appliedValue: s.naturalOrders, confirmedAt: Date.now(),
    });
    next = withEvidence(next, `sales:${m}:promotionBudget`, {
      source: "ai", status: "confirmed", appliedValue: s.promotionBudget, confirmedAt: Date.now(),
    });
    if ((s.promotionOrders || 0) > 0) {
      next = withEvidence(next, `sales:${m}:promotionCostPerOrder`, {
        source: "ai", status: "confirmed",
        appliedValue: r2((s.promotionBudget || 0) / s.promotionOrders), confirmedAt: Date.now(),
      });
    }
  }
  return next;
}
