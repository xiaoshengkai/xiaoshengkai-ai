/**
 * 外卖开店模拟器 — 证据目标的人类可读描述
 * 把内部 EvidenceTarget 键翻译成「哪一关 / 哪个实体 / 哪个字段 / 当前值 / 原因」，
 * 供地图与报告共用的复核清单渲染，避免两个组件硬编码字段名。
 */
import type { MerchantStore, EvidenceTarget, EvidenceSource, MerchantLevelId } from "./types";
import { getBusinessValue, getEvidenceSummary, isEvidenceStale } from "./reference";
import { LEVELS } from "./game";

export type EvidenceReviewStatus = "unmarked" | "preset" | "web" | "ai" | "stale";

export type EvidenceFormat = "money" | "count" | "percent" | "cost-per-order";

export interface EvidenceReviewItem {
  target: EvidenceTarget;
  levelId: MerchantLevelId;
  groupLabel: string;
  entityLabel: string;
  fieldLabel: string;
  value: number | null;
  format: EvidenceFormat;
  sourceLabel: string;
  status: EvidenceReviewStatus;
  reason: string;
}

const SOURCE_LABEL: Record<EvidenceSource, string> = {
  user: "用户实填",
  preset: "参考估算",
  web: "联网参考",
  ai: "AI 预测",
};

const PHASE_LABEL: Record<number, string> = Object.fromEntries(
  Array.from({ length: 12 }, (_, i) => [i + 1, `第${i + 1}月`]),
);

const REASON: Record<EvidenceReviewStatus, string> = {
  unmarked: "没有来源信息，需要确认当前值",
  preset: "使用本地行业参考值，需要结合实际情况复核",
  web: "来自公开网络资料，需要以商家后台为准",
  ai: "来自 AI 预测，需要确认经营假设",
  stale: "城市/品类/面积已变化，原参考值已过期",
};

function levelName(id: MerchantLevelId): string {
  return LEVELS.find((l) => l.id === id)?.name ?? `第${id}关`;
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
  const m = target.match(/^sales:(\d{1,2}):/);
  return m ? Number(m[1]) : null;
}

/** 把目标键翻译成人可读描述；用于地图/报告的复核清单 */
export function describeEvidenceTarget(store: MerchantStore, target: EvidenceTarget): EvidenceReviewItem {
  const ev = store.fieldEvidence?.[target];
  let status: EvidenceReviewStatus = "unmarked";
  if (ev && ev.status === "confirmed") {
    if (isEvidenceStale(store, target, ev)) status = "stale";
    else if (ev.source !== "user") status = ev.source;
  }
  const sourceLabel = ev ? SOURCE_LABEL[ev.source] : "未标记";

  let levelId: MerchantLevelId;
  let entityLabel = "";
  let fieldLabel = "";
  let format: EvidenceFormat = "money";

  if (target.startsWith("location:")) {
    levelId = 2;
    const id = locationId(target, "location") ?? "";
    entityLabel = store.locations.find((l) => l.id === id)?.name || "经营地址";
    fieldLabel = "年租金";
  } else if (target.startsWith("staff:")) {
    levelId = 3;
    const id = locationId(target, "staff") ?? "";
    const all = [...store.staffing.base, ...store.staffing.tiers.flatMap((t) => t.members)];
    entityLabel = all.find((m) => m.id === id)?.role || "员工";
    fieldLabel = "月工资";
  } else if (target.startsWith("product:")) {
    levelId = 4;
    const id = locationId(target, "product") ?? "";
    entityLabel = store.products.find((p) => p.id === id)?.name || "商品";
    if (target.endsWith(":lossRate")) {
      fieldLabel = "损耗率";
      format = "percent";
    } else {
      fieldLabel = "食材成本";
    }
  } else if (target.startsWith("sales:")) {
    levelId = 6;
    const m = salesMonth(target);
    entityLabel = m ? PHASE_LABEL[m] ?? `第${m}月` : "阶段";
    if (target.endsWith(":naturalOrders")) {
      fieldLabel = "自然订单量";
      format = "count";
    } else if (target.endsWith(":promotionBudget")) {
      fieldLabel = "推广预算";
    } else {
      fieldLabel = "获客成本";
      format = "cost-per-order";
    }
  } else if (target.startsWith("costs:")) {
    levelId = 3;
    if (target.endsWith(":utilities")) fieldLabel = "月水电气";
    else if (target.endsWith(":renovation")) fieldLabel = "装修";
    else fieldLabel = "设备";
  } else {
    levelId = 5;
    entityLabel = "淘宝闪购";
    fieldLabel = target === "platform:commissionRate" ? "平台扣点" : "商家配送费";
    if (target === "platform:commissionRate") format = "percent";
  }

  return {
    target,
    levelId,
    groupLabel: levelName(levelId),
    entityLabel,
    fieldLabel,
    value: getBusinessValue(store, target),
    format,
    sourceLabel,
    status,
    reason: REASON[status],
  };
}

/** 当前需要复核的全部证据项（按关卡排序，稳定输出） */
export function getEvidenceReviewItems(store: MerchantStore): EvidenceReviewItem[] {
  const { reviewTargets } = getEvidenceSummary(store);
  return reviewTargets
    .map((t) => describeEvidenceTarget(store, t))
    .sort((a, b) => a.levelId - b.levelId);
}
