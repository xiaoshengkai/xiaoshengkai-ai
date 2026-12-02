/**
 * 外卖开店模拟器 — 闯关地图关卡规则
 * 纯函数、无副作用、不读环境。关卡号 1~6 主关，可自由跳转，通关后解锁经营结算。
 * 「已通关」只代表用户主动点击过通关且当前资料仍满足最低条件，不构成经营成功暗示。
 */
import type { MerchantStore, MerchantLevelId } from "./types";
import { getReportReadiness } from "./calculate";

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
      { label: "基础人员与老板工资", test: (s) => s.staffing.base.length > 0 },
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
      { label: "至少一个典型购物篮", test: (s) => s.baskets.length > 0 },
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
    ],
  },
  {
    id: 6,
    name: "流量决战",
    goal: "推演订单、推广与最终利润",
    icon: "trending-up",
    accent: "bg-lime-soft",
    checks: [
      { label: "四个阶段自然订单量已确认", test: (s) => s.sales.length >= 4 && s.sales.every((p) => p.naturalOrders > 0) },
      { label: "推广预算与新增订单已填写", test: (s) => s.sales.length >= 4 && s.sales.every((p) => p.promotionBudget >= 0 && p.promotionOrders >= 0) },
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
