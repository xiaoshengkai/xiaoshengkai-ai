/**
 * 外卖开店模拟器 — 关键字段参考值与证据层
 * 纯函数、无副作用、不读环境、不调网络/LLM。联网校正与 AI 预测由调用方注入结果。
 * 参考助手绝不自动改业务数据：只有显式「采用参考值 / 用户手工输入」才写入。
 * 证据层不参与财务计算，计算引擎零改动。
 */
import type {
  MerchantStore,
  EvidenceTarget,
  ReferenceRange,
  CityTier,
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
    return range(5, 6.6, 8, "%", "淘宝闪购技术服务费（2026 新合同普遍 6.6%，保底 1.49 元/单），优先采用联网规则", store);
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
  if (target.startsWith("sales:") && target.endsWith(":promotionCostPerOrder")) {
    return range(2, 5, 10, "元/新增订单", "参考同城外卖获客成本", store);
  }
  return null; // naturalOrders / promotionBudget 由 AI 预测提供，不提供本地预设
}

function locationId(target: EvidenceTarget, prefix: "location" | "staff"): string | null {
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

function setStaffSalary(store: MerchantStore, id: string, value: number): MerchantStore {
  const base = store.staffing.base.map((m) => (m.id === id ? { ...m, monthlySalary: value, salaryConfirmed: true } : m));
  const tiers = store.staffing.tiers.map((t) => ({
    ...t,
    members: t.members.map((m) => (m.id === id ? { ...m, monthlySalary: value, salaryConfirmed: true } : m)),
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
  const locId = locationId(target, "location");
  if (locId) {
    return {
      ...store,
      locations: store.locations.map((l) => (l.id === locId ? { ...l, costs: { ...l.costs, annualRent: value } } : l)),
    };
  }
  const staffId = locationId(target, "staff");
  if (staffId) return setStaffSalary(store, staffId, value);
  const month = salesMonth(target);
  if (month) {
    const field = target.endsWith(":naturalOrders") ? "naturalOrders" : target.endsWith(":promotionBudget") ? "promotionBudget" : null;
    if (!field) return store;
    const exists = store.sales.some((s) => s.monthIndex === month);
    const sales = exists
      ? store.sales.map((s) => (s.monthIndex === month ? { ...s, [field]: value } : s))
      : [...store.sales, { monthIndex: month, calendarMonth: null, naturalOrders: 0, promotionBudget: 0, promotionOrders: 0, activities: null, naturalOrdersReference: null, [field]: value }];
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
  const locId = locationId(target, "location");
  if (locId) return store.locations.find((l) => l.id === locId)?.costs?.annualRent ?? null;
  const staffId = locationId(target, "staff");
  if (staffId) {
    const all = [...store.staffing.base, ...store.staffing.tiers.flatMap((t) => t.members)];
    return all.find((m) => m.id === staffId)?.monthlySalary ?? null;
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

/** 参考档位：低 / 常见（中位）/ 高 */
export type ReferenceBand = "low" | "mid" | "high";

/** 依据参考区间和店铺上下文换算成实际业务值；上下文不足（如无面积）返回 null */
export function computeAppliedValue(store: MerchantStore, target: EvidenceTarget, ref: ReferenceRange, band: ReferenceBand = "mid"): number | null {
  const v = ref[band];
  if (target === "platform:commissionRate") return v / 100;
  if (target.startsWith("location:")) {
    const area = storeArea(store);
    if (area <= 0) return null;
    return r2(v * 12 * area);
  }
  if (target === "costs:monthlyFixed:utilities" || target === "costs:oneTime:renovation") {
    const area = storeArea(store);
    if (area <= 0) return null;
    return r2(v * area);
  }
  return r2(v); // 设备 / 工资 / 配送费 / 获客成本
}

/** 采用参考值：直接写业务值；上下文不足返回 null。 */
export function applyReference(store: MerchantStore, target: EvidenceTarget, ref: ReferenceRange, _source = "preset", band: ReferenceBand = "mid"): MerchantStore | null {
  const value = computeAppliedValue(store, target, ref, band);
  if (value === null) return null;
  return setBusinessValue(store, target, value);
}
