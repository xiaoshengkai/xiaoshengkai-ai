/**
 * 外卖开店模拟器 — 闯关地图关卡规则
 * 纯函数、无副作用、不读环境。关卡号 1~6 主关，可自由跳转，通关后解锁经营结算。
 * 「已通关」只代表用户主动点击过通关且当前资料仍满足最低条件，不构成经营成功暗示。
 */
import type { MerchantStore, MerchantLevelId } from "./types";
import { capacityFlow } from './demand-flow';
import { hasCompleteMenu } from "./materials";
import {
  getReportReadiness,
  calculateBasket,
  calculateSimulation,
  buildPhases,
  calculateLocationMonthlyCosts,
  calculateAnnualSummary,
  validateActivities,
  isBasketCalculationReady,
  isSimulationCalculationReady,
} from "./calculate";

export interface LevelCheck {
  label: string;
  test: (store: MerchantStore) => boolean;
}

export interface LevelMeta {
  id: MerchantLevelId;
  name: string;
  goal: string;
  icon: string; // lucide 图标 key，客户端映射
  accent: string; // tailwind 背景类
  checks: LevelCheck[];
}

export interface LevelReadiness {
  ready: boolean;
  completedTasks: number;
  totalTasks: number;
  missing: string[];
}

const EPS = 1e-9;

export const LEVELS: LevelMeta[] = [
  {
    id: 1,
    name: "定位起航",
    goal: "确定卖什么、在哪卖、投多少钱",
    icon: "compass",
    accent: "bg-blue-soft",
    checks: [
      { label: "主营品类", test: (s) => s.profile.category.trim() !== "" },
      { label: "城市", test: (s) => s.profile.city.trim() !== "" },
      { label: "可投入资金", test: (s) => s.profile.availableCapital > 0 },
      { label: "目标月净利润", test: (s) => s.profile.targetNetProfit > 0 },
    ],
  },
  {
    id: 2,
    name: "黄金选址",
    goal: "选定经营地址，摸清周边环境",
    icon: "map-pin",
    accent: "bg-orange-soft",
    checks: [
      { label: "已选定经营地址", test: (s) => s.locations.some((l) => l.selected) },
    ],
  },
  {
    id: 3,
    name: "成本防线",
    goal: "算清启动投入与每月固定成本",
    icon: "coins",
    accent: "bg-yellow-soft",
    checks: [
      {
        label: "基础人员与老板工资",
        test: (s) =>
          s.staffing.base.length > 0 &&
          s.staffing.base.every(
            (m) =>
              m.role.trim() !== "" &&
              m.count > 0 && m.monthlySalary >= 0 && m.salaryConfirmed,
          ),
      },
    ],
  },
  {
    id: 4,
    name: "菜单炼金",
    goal: "把每单利润炼出来",
    icon: "package",
    accent: "bg-pink-soft",
    checks: [
      { label: "至少一个商品/套餐", test: (s) => s.products.length > 0 },
      { label: "食材与耗材库", test: (s) => s.materials.length > 0 },
      { label: "所有菜单配方完整", test: hasCompleteMenu },
      { label: "至少一个典型购物篮", test: (s) => s.baskets.length > 0 },
      { label: "所有购物篮均已添加商品", test: (s) => s.baskets.every((basket) => basket.items.length > 0) },
      {
        label: "购物篮订单占比合计 100%",
        test: (s) => {
          if (s.baskets.length === 0) return false;
          const sum = s.baskets.reduce((acc, b) => acc + (b.orderShare || 0), 0);
          return Math.abs(sum - 100) < EPS;
        },
      },
    ],
  },
  {
    id: 5,
    name: "平台攻坚",
    goal: "锁定平台规则与活动承担",
    icon: "percent",
    accent: "bg-purple-soft",
    checks: [
      { label: "平台规则已确认", test: (s) => s.platformRules.confirmed === true },
      { label: "活动参数完整有效", test: (s) => validateActivities(s.activities).valid },
    ],
  },
  {
    id: 6,
    name: "流量决战",
    goal: "AI 预测 12 个月销量与淡旺季",
    icon: "trending-up",
    accent: "bg-lime-soft",
    checks: [
      { label: "计划开业月已选", test: (s) => !!(s.profile.openMonth && s.profile.openMonth.trim() !== "") },
      { label: "客群需求已就绪", test: (s) => s.profile.marketCapacity?.mode === 'capacity' ? capacityFlow(s).audience.confirmed : !!s.profile.audience && s.profile.audience.confirmed },
      { label: "营业时段已选择", test: (s) => (s.profile.businessHours?.length ?? 0) > 0 },
      { label: "年度预测 12 个月完整", test: (s) => s.sales.length === 12 && s.sales.every((p) => p.naturalOrders > 0) },
      { label: "订单损失参数已确认", test: (s) => s.loss.confirmed === true },
      { label: "税费参数已确认", test: (s) => s.tax.confirmed === true },
    ],
  },
];

export function getLevelMeta(levelId: MerchantLevelId): LevelMeta {
  return LEVELS.find((l) => l.id === levelId) ?? LEVELS[0];
}

export function getLevelReadiness(store: MerchantStore, levelId: MerchantLevelId): LevelReadiness {
  const meta = getLevelMeta(levelId);
  const missing = meta.checks.filter((c) => !c.test(store)).map((c) => c.label);
  return {
    ready: missing.length === 0,
    completedTasks: meta.checks.length - missing.length,
    totalTasks: meta.checks.length,
    missing,
  };
}

/** 有效通关关卡 = 曾主动点击通关 且 当前资料仍满足最低条件（关键资料被删则自动失效） */
export function getEffectiveCompletedLevels(store: MerchantStore): MerchantLevelId[] {
  const claimed = store.gameProgress?.completedLevels ?? [];
  return LEVELS.filter(
    (l) => claimed.includes(l.id) && getLevelReadiness(store, l.id).ready,
  ).map((l) => l.id);
}

/** 六关均有效通关且报告资料完整，才开放经营结算 */
export function canOpenBusinessResult(store: MerchantStore): boolean {
  const done = new Set(getEffectiveCompletedLevels(store));
  const allLevelsDone = LEVELS.every((l) => done.has(l.id));
  return allLevelsDone && getReportReadiness(store).length === 0;
}

export type MetricFormat = "money" | "count" | "percent";

export interface LevelMetric {
  label: string;
  value: number | null; // null = 暂不可算
  format: MetricFormat;
}

/** 按购物篮订单占比加权平均某个单笔指标（客单价/贡献利润等）；配方不完整时返回 null */
function basketWeighted(store: MerchantStore, pick: (r: ReturnType<typeof calculateBasket>) => number): number | null {
  if (!isBasketCalculationReady(store)) return null;
  const total = store.baskets.reduce((s, b) => s + (b.orderShare || 0), 0);
  if (total <= 0) return null;
  let sum = 0;
  for (const b of store.baskets) {
    const r = calculateBasket(b, store.products, store.materials, store, store.activities);
    sum += pick(r) * ((b.orderShare || 0) / total);
  }
  return sum;
}

function oneTimeTotal(store: MerchantStore): number {
  const c = store.costs.oneTime;
  return (
    c.renovation +
    c.equipment +
    c.franchiseFee +
    c.transferFee +
    c.agencyFee +
    c.license +
    c.initialInventory +
    c.openingPromotion
  );
}

function monthlyFixedTotal(store: MerchantStore): number {
  const c = store.costs.monthlyFixed;
  return c.rent + c.utilities + c.property + c.network + c.garbage + c.other;
}

function baseLaborTotal(store: MerchantStore): number {
  return store.staffing.base.reduce((s, m) => s + (m.count || 0) * (m.monthlySalary || 0), 0);
}

/** 各关卡通关结算时展示的经营指标；纯函数，与关卡校验同源 */
export function getLevelMetrics(store: MerchantStore, levelId: MerchantLevelId): LevelMetric[] {
  switch (levelId) {
    case 1:
      return [
        { label: "可投入资金", value: store.profile.availableCapital || 0, format: "money" },
        { label: "预留周转金", value: store.profile.workingCapital || 0, format: "money" },
        { label: "目标月净利润", value: store.profile.targetNetProfit || 0, format: "money" },
      ];
    case 2: {
      const loc = store.locations.find((l) => l.selected);
      if (!loc) {
        return [
          { label: "年租金", value: null, format: "money" },
          { label: "月场地成本", value: null, format: "money" },
        ];
      }
      return [
        { label: "年租金", value: loc.costs.annualRent || 0, format: "money" },
        { label: "月场地成本", value: calculateLocationMonthlyCosts(loc.costs).venueMonthlyTotal, format: "money" },
      ];
    }
    case 3:
      return [
        { label: "一次性投入合计", value: oneTimeTotal(store), format: "money" },
        { label: "月固定成本", value: monthlyFixedTotal(store), format: "money" },
        { label: "基础人工月成本", value: baseLaborTotal(store), format: "money" },
      ];
    case 4:
      return [
        { label: "平均客单价", value: basketWeighted(store, (r) => r.grossProduct), format: "money" },
        { label: "单均贡献利润", value: basketWeighted(store, (r) => r.contribution), format: "money" },
      ];
    case 5:
      return [
        { label: "活动后单均贡献利润", value: basketWeighted(store, (r) => r.contribution), format: "money" },
        { label: "平台扣点率", value: (store.platformRules.commissionRate ?? 0) * 100, format: "percent" },
      ];
    case 6: {
      if (!isSimulationCalculationReady(store) || store.sales.length < 12) {
        return [
          { label: "年度净利润", value: null, format: "money" },
          { label: "最佳月净利润", value: null, format: "money" },
          { label: "回本周期", value: null, format: "count" },
          { label: "现金流最低点", value: null, format: "money" },
        ];
      }
      const sim = calculateSimulation(store, buildPhases(store));
      const annual = calculateAnnualSummary(store);
      return [
        { label: "年度净利润", value: annual?.annualNetProfit ?? null, format: "money" },
        { label: "最佳月净利润", value: annual?.bestMonth.netProfit ?? null, format: "money" },
        { label: "开业现金回收期（月）", value: sim.cashRecoveryMonths, format: "count" },
        { label: "现金流最低点", value: sim.minCash, format: "money" },
      ];
    }
  }
}
